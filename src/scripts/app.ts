/**
 * The tracker's interface: renders the collection and saves every edit as it's made.
 * Data rules live in src/lib; reusable pieces of interface live in ./ui.
 */
import { amazonLink } from '../lib/amazon';
import { parseBackup, parseBackupPhotos, parseCsv, toCsv } from '../lib/backup';
import { Collection } from '../lib/collection';
import type { CollectionData } from '../lib/collection';
import { getPhoto, prunePhotos, savePhotos } from '../lib/photos';
import { getRefreshState, runRefresh, shouldAutoRefresh } from '../lib/refresh';
import { computeStats } from '../lib/stats';
import type { MoneyTotal } from '../lib/stats';
import { isWished } from '../lib/types';
import type { ComparisonConfidence, Fragrance, ImportedFragrance, RefreshState, SyncRecord } from '../lib/types';
import { parseFragranceInput } from '../lib/validate';
import { browserStorage, cardLayout, download, prefs, reduceMotion } from './ui/browser';
import { byId, el, icon } from './ui/dom';
import { clearFieldError, errorSlot, fieldBlock, parsers } from './ui/fields';
import type { FieldInput, Parsed } from './ui/fields';
import { makeFlacon, paintGlass } from './ui/flacon';
import { relativeTime, safeHttpUrl, shortDate, todayLocal, usd } from './ui/format';
import { makePhotoField } from './ui/photo-field';
import type { PhotoField } from './ui/photo-field';
import { createShelf } from './ui/shelf';
import { toast } from './ui/toast';

const { storage, persistent: storageAvailable } = browserStorage();
const collection = new Collection(storage).load();

const errorMessage = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/** Routine autosave feedback goes to a quiet status line, not a toast. */
const saveStatus = byId<HTMLParagraphElement>('save-status');
function noteSaved(name: string): void {
  if (!storageAvailable || collection.writeFailed) return; // never claim "saved" when it isn't kept
  saveStatus.textContent = `Saved ${name}`;
}

/* ================================================================== */
/* State                                                              */
/* ================================================================== */

type SortKey = 'purchased' | 'name' | 'comparison' | 'price' | 'updated';
type Filter = 'all' | 'owned' | 'wishlist' | 'unowned';

const state = new Map<number, Fragrance>(collection.list().map((f) => [f.id, f]));

const view = {
  search: '',
  filter: (prefs.get('hawas.filter') as Filter | null) ?? 'all',
  sortKey: (prefs.get('hawas.sortKey') as SortKey | null) ?? 'name',
  sortDir: (prefs.get('hawas.sortDir') === 'desc' ? 'desc' : 'asc') as 'asc' | 'desc',
};
if (!['all', 'owned', 'wishlist', 'unowned'].includes(view.filter)) view.filter = 'all';
if (!['purchased', 'name', 'comparison', 'price', 'updated'].includes(view.sortKey)) view.sortKey = 'name';

/* ================================================================== */
/* Saving (debounced, per fragrance)                                  */
/* ================================================================== */

type Patch = Partial<Record<string, string | number | boolean | null>>;
const pending = new Map<number, { patch: Patch; timer: number | null }>();
const SAVE_DELAY = 700;

function queueSave(id: number, patch: Patch, immediate = false): void {
  const entry = pending.get(id) ?? { patch: {}, timer: null };
  Object.assign(entry.patch, patch);
  if (entry.timer !== null) clearTimeout(entry.timer);
  entry.timer = immediate ? null : window.setTimeout(() => flush(id), SAVE_DELAY);
  pending.set(id, entry);
  if (immediate) flush(id);
}

function hasPending(id: number, field: string): boolean {
  return !!pending.get(id) && field in (pending.get(id)?.patch ?? {});
}

function flush(id: number, quiet = false): void {
  const entry = pending.get(id);
  if (!entry) return;
  pending.delete(id);
  if (entry.timer !== null) clearTimeout(entry.timer);
  const row = rows.get(id);
  try {
    const parsed = parseFragranceInput(entry.patch);
    if (!parsed.ok) throw new Error(parsed.error);
    const saved = collection.update(id, parsed.value);
    if (!saved) throw new Error('This fragrance was deleted, possibly in another tab.');
    state.set(id, saved);
    syncRow(saved);
    refreshSummary();
    afterPersonalSave();
    if (quiet) return;
    if ('wishlist' in entry.patch) {
      toast(saved.wishlist ? `${saved.name} added to your wishlist` : `${saved.name} removed from your wishlist`);
      applyViewWhenIdle(id);
    } else if ('purchased' in entry.patch) {
      toast(saved.purchased ? `${saved.name} added to your shelf` : `${saved.name} removed from your shelf`);
      applyViewWhenIdle(id);
      // On a phone, open "Your bottle" so the price can be filled in, without moving focus.
      if (saved.purchased && saved.purchase_price == null && cardLayout.matches) setDetails(id, true);
    } else noteSaved(saved.name);
  } catch (err) {
    toast(errorMessage(err, 'Save failed.'), 'error');
    renderDataStatus();
    // Resync from last known good state so the UI doesn't lie about what's saved.
    const known = collection.get(id);
    if (known && row) {
      state.set(id, known);
      syncRow(known, true);
    }
  }
}

function flushAll(): void {
  for (const id of [...pending.keys()]) flush(id, true);
}
// Saves are local and synchronous, so flushing on the way out always completes.
window.addEventListener('pagehide', flushAll);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushAll();
});

/** Wire an input to autosave. Saves after a pause while typing, and immediately on blur. */
function bindField(input: FieldInput, id: number, field: string, parse: (v: string) => Parsed): void {
  const handle = (immediate: boolean) => {
    const r = parse(input.value);
    if (!r.ok) {
      input.setAttribute('aria-invalid', 'true');
      if (immediate) errorSlot(input).textContent = r.error;
      return;
    }
    clearFieldError(input);
    const current = state.get(id);
    const before = current ? (current as unknown as Record<string, unknown>)[field] ?? null : null;
    if (before === r.value && !hasPending(id, field)) return;
    queueSave(id, { [field]: r.value }, immediate);
  };
  input.dataset.field = field;
  if (input instanceof HTMLSelectElement || (input instanceof HTMLInputElement && input.type === 'date')) {
    input.addEventListener('change', () => handle(true));
  } else {
    input.addEventListener('input', () => handle(false));
    input.addEventListener('blur', () => handle(true));
  }
}

/* ================================================================== */
/* Rows                                                               */
/* ================================================================== */

interface RowRefs {
  tbody: HTMLTableSectionElement;
  check: HTMLInputElement;
  nameBtn: HTMLButtonElement;
  verify: HTMLSpanElement;
  flacon: HTMLSpanElement;
  cmp: HTMLSpanElement;
  conf: HTMLSpanElement;
  priceValue: HTMLSpanElement;
  priceMeta: HTMLSpanElement;
  wish: HTMLButtonElement;
  more: HTMLButtonElement;
  details: HTMLTableRowElement;
  // drawer
  photo: PhotoField;
  pdate: HTMLInputElement;
  pprice: HTMLInputElement;
  price: HTMLInputElement;
  notes: HTMLTextAreaElement;
  cmpInput: HTMLInputElement;
  confSelect: HTMLSelectElement;
  profile: HTMLParagraphElement;
  profileToggle: HTMLButtonElement;
  source: HTMLParagraphElement;
  nameInput: HTMLInputElement;
  scent: HTMLTextAreaElement;
  amzLink: HTMLAnchorElement;
  amzLabel: HTMLSpanElement;
  amzEdit: HTMLButtonElement;
  amzUrl: HTMLInputElement;
  amzUrlWrap: HTMLLabelElement;
  meta: HTMLParagraphElement;
}

const rows = new Map<number, RowRefs>();
const table = byId<HTMLTableElement>('ftable');

const VERIFY_LABEL: Record<Fragrance['verification_status'], string> = {
  verified: 'Official listing',
  third_party: 'Retailer listing',
  unverified: 'Unverified',
};
const VERIFY_HELP: Record<Fragrance['verification_status'], string> = {
  verified: 'Listed on an official Rasasi store.',
  third_party: 'Listed by fragrance databases or retailers; not verified on an official Rasasi store.',
  unverified: 'Little or no evidence this release exists yet.',
};
const CONF_LABEL: Record<ComparisonConfidence, string> = {
  community: 'widely cited',
  disputed: 'disputed',
  unconfirmed: 'unconfirmed',
  none: '',
};
const PROFILE_PREVIEW_CHARS = 280;

function lastTouched(f: Fragrance): string {
  return [f.updated_at, f.last_checked_at].filter((x): x is string => !!x).sort().pop() ?? f.updated_at;
}

const cell = (cls: string, children: (Node | string)[]) => el('td', { class: cls, role: 'cell' }, children);

function buildRow(f: Fragrance): RowRefs {
  const id = f.id;
  const tbody = el('tbody', { class: 'frag', 'data-id': String(id), role: 'rowgroup' });
  const tr = el('tr', { class: 'main', role: 'row' });
  const detailsId = `details-${id}`;

  // Owned
  const check = el('input', { type: 'checkbox' });
  const checkLabel = el('label', { class: 'check' }, [check, el('span', { text: 'Owned' }), el('span', { class: 'visually-hidden', text: `: ${f.name}` })]);
  check.addEventListener('change', () => {
    const cur = state.get(id);
    const patch: Patch = { purchased: check.checked };
    if (check.checked && !cur?.purchase_date) patch.purchase_date = todayLocal();
    queueSave(id, patch, true);
  });

  // Name + provenance
  const nameBtn = el('button', { type: 'button', class: 'name-btn', 'aria-expanded': 'false', 'aria-controls': detailsId });
  const verify = el('span', { class: 'verify' });
  const flacon = makeFlacon();
  nameBtn.addEventListener('click', () => setDetails(id));

  // Comparison
  const cmp = el('span', { class: 'cmp' });
  const conf = el('span', { class: 'conf' });

  // Current price (read-only here; edited in the drawer)
  const priceValue = el('span', { class: 'price-value' });
  const priceMeta = el('span', { class: 'meta' });

  const more = el('button', { type: 'button', class: 'icon-btn more-btn', 'aria-expanded': 'false', 'aria-controls': detailsId, 'aria-label': `Details for ${f.name}` }, [icon('chevron')]);
  more.addEventListener('click', () => setDetails(id));

  const wish = el('button', { type: 'button', class: 'icon-btn wish-btn', 'aria-label': `Wishlist: ${f.name}` }, [icon('heart')]);
  wish.addEventListener('click', () => queueSave(id, { wishlist: !state.get(id)?.wishlist }, true));

  tr.append(
    cell('c-own', [checkLabel]),
    cell('c-name', [el('div', { class: 'ident' }, [flacon, el('div', { class: 'ident-text' }, [nameBtn, verify])])]),
    cell('c-cmp', [cmp, conf]),
    cell('c-price', [el('span', { class: 'price-label', text: 'Current price' }), priceValue, priceMeta]),
    cell('c-more', [wish, more]),
  );

  /* ---------- Drawer (kept mounted; hidden when closed) ---------- */
  const photo = makePhotoField((photoId) => {
    queueSave(id, { photo_id: photoId }, true);
    return collection.get(id)?.photo_id === photoId;
  });
  const pdate = el('input', { type: 'date', class: 'field', max: todayLocal() });
  const pprice = el('input', { class: 'field', inputmode: 'decimal', placeholder: 'What you paid' });
  const price = el('input', { class: 'field', inputmode: 'decimal', placeholder: 'What it sells for now' });
  const notes = el('textarea', { class: 'field notes', rows: '3', maxlength: '5000', placeholder: 'How it wears, where you bought it…' });
  bindField(pdate, id, 'purchase_date', parsers.date);
  bindField(pprice, id, 'purchase_price', parsers.money);
  bindField(price, id, 'price', parsers.money);
  bindField(notes, id, 'notes', parsers.text);

  const cmpInput = el('input', { class: 'field', maxlength: '300' });
  const confSelect = el('select', { class: 'field' });
  for (const [v, label] of [['community', 'Widely cited'], ['disputed', 'Disputed'], ['unconfirmed', 'Unconfirmed'], ['none', 'No comparison']] as const) {
    confSelect.append(el('option', { value: v, text: label }));
  }
  bindField(cmpInput, id, 'comparison_fragrance', parsers.text);
  bindField(confSelect, id, 'comparison_confidence', (v) => ({ ok: true, value: v }));

  const profile = el('p', { class: 'profile-text', id: `profile-${id}` });
  const profileToggle = el('button', { type: 'button', class: 'link-btn', 'aria-expanded': 'false', 'aria-controls': profile.id, text: 'Read full description' });
  profileToggle.addEventListener('click', () => {
    const open = profileToggle.getAttribute('aria-expanded') !== 'true';
    profileToggle.setAttribute('aria-expanded', String(open));
    profileToggle.textContent = open ? 'Show less' : 'Read full description';
    profile.classList.toggle('clamped', !open);
  });
  const source = el('p', { class: 'source' });

  const nameInput = el('input', { class: 'field', maxlength: '120' });
  const scent = el('textarea', { class: 'field', rows: '4', maxlength: '4000' });
  bindField(nameInput, id, 'name', parsers.requiredText);
  bindField(scent, id, 'scent_profile', parsers.text);
  const advanced = el('details', { class: 'advanced' }, [
    el('summary', { text: 'Edit catalog details' }),
    fieldBlock('Name', nameInput),
    fieldBlock('Catalog description', scent, { hint: 'Editing replaces the catalog text. Fields you change are protected from future catalog refreshes.' }),
  ]);

  const amzLabel = el('span');
  const amzLink = el('a', { class: 'amz-link', target: '_blank', rel: 'noopener noreferrer' }, [amzLabel, icon('external')]);
  const amzEdit = el('button', { type: 'button', class: 'icon-btn', 'aria-label': `Edit Amazon link for ${f.name}`, 'aria-expanded': 'false' }, [icon('pencil')]);
  const amzUrl = el('input', { type: 'url', class: 'field', placeholder: 'https://www.amazon.com/dp/…' });
  const amzUrlWrap = fieldBlock('Amazon product link', amzUrl, { cls: 'amz-url-wrap' });
  amzUrlWrap.hidden = true;
  amzEdit.addEventListener('click', () => {
    amzUrlWrap.hidden = !amzUrlWrap.hidden;
    amzEdit.setAttribute('aria-expanded', String(!amzUrlWrap.hidden));
    if (!amzUrlWrap.hidden) amzUrl.focus();
  });
  bindField(amzUrl, id, 'amazon_url', parsers.amazon);

  const meta = el('p', { class: 'drawer-meta' });
  const del = el('button', { type: 'button', class: 'btn btn-danger' }, [icon('trash'), 'Delete fragrance']);
  del.addEventListener('click', () => removeFragrance(id));

  const drawer = el('div', { class: 'drawer' }, [
    el('div', { class: 'drawer-grid' }, [
      el('section', { 'aria-label': `Your bottle: ${f.name}` }, [
        el('h3', { text: 'Your bottle' }),
        photo.node,
        el('div', { class: 'form-grid' }, [
          fieldBlock('Purchase date', pdate, { hint: 'If blank, checking Owned sets today’s date. Change it if needed.' }),
          fieldBlock('Purchase price (USD)', pprice),
        ]),
        el('div', { class: 'form-grid' }, [fieldBlock('Current price (USD)', price, { hint: 'What it sells for now, separate from what you paid.' })]),
        fieldBlock('My notes', notes),
      ]),
      el('section', { 'aria-label': `Comparison: ${f.name}` }, [
        el('h3', { text: 'Comparison' }),
        el('div', { class: 'form-grid' }, [fieldBlock('Smells like', cmpInput, { cls: 'span-2' }), fieldBlock('Comparison confidence', confSelect)]),
        el('p', { class: 'drawer-note', text: 'Comparisons are community opinions, not official clones.' }),
        el('div', { class: 'profile' }, [el('h4', { text: 'Catalog description' }), profile, profileToggle, source]),
        advanced,
      ]),
    ]),
    el('div', { class: 'drawer-foot' }, [el('div', { class: 'amz' }, [amzLink, amzEdit, amzUrlWrap]), meta]),
    el('div', { class: 'drawer-delete' }, [del]),
  ]);
  const details = el('tr', { class: 'details', id: detailsId, role: 'row' }, [el('td', { colspan: '5', role: 'cell' }, [drawer])]);
  details.hidden = true;
  tbody.append(tr, details);

  // Re-filtering waits until focus leaves this record (see applyViewWhenIdle).
  tbody.addEventListener('focusout', (e) => {
    if (deferredView && !tbody.contains(e.relatedTarget as Node | null)) setTimeout(runDeferredView, 0);
  });

  const refs: RowRefs = {
    tbody, check, nameBtn, verify, flacon, cmp, conf, priceValue, priceMeta, wish, more, details,
    photo, pdate, pprice, price, notes, cmpInput, confSelect, profile, profileToggle, source, nameInput, scent,
    amzLink, amzLabel, amzEdit, amzUrl, amzUrlWrap, meta,
  };
  rows.set(id, refs);
  syncRow(f, true);
  return refs;
}

/** Push fragrance data into a row without clobbering a field the user is typing in. */
function syncRow(f: Fragrance, force = false): void {
  const r = rows.get(f.id);
  if (!r) return;
  const active = document.activeElement;
  const setVal = (input: FieldInput, value: string, field: string) => {
    if (!force && (input === active || hasPending(f.id, field))) return;
    input.value = value;
    clearFieldError(input);
  };

  r.tbody.classList.toggle('owned', f.purchased);
  r.check.checked = f.purchased;
  paintGlass(r.tbody, f);
  r.flacon.classList.toggle('owned', f.purchased);

  r.wish.hidden = f.purchased; // the shelf wins: a bottle you own isn't on the wishlist
  r.wish.setAttribute('aria-pressed', String(f.wishlist));

  r.nameBtn.textContent = f.name;
  r.verify.className = `verify ${f.verification_status}`;
  r.verify.textContent = VERIFY_LABEL[f.verification_status];
  r.verify.title = VERIFY_HELP[f.verification_status];

  r.cmp.textContent = f.comparison_fragrance ?? 'No comparison entered';
  r.cmp.classList.toggle('cmp-none', !f.comparison_fragrance);
  r.conf.textContent = CONF_LABEL[f.comparison_confidence];
  r.conf.className = `conf ${f.comparison_confidence}`;
  r.conf.hidden = !CONF_LABEL[f.comparison_confidence] || !f.comparison_fragrance;

  r.priceValue.textContent = f.price != null ? usd(f.price) : 'Not entered';
  r.priceValue.classList.toggle('none', f.price == null);
  r.priceMeta.textContent = f.price == null ? '' : `${f.price_source === 'api' ? 'From pricing API' : 'Entered'} ${shortDate(f.price_updated_at)}`;

  // Drawer
  if (!r.details.hidden) r.photo.show(f); // photos load when the drawer opens
  setVal(r.pdate, f.purchase_date ?? '', 'purchase_date');
  setVal(r.pprice, f.purchase_price != null ? f.purchase_price.toFixed(2) : '', 'purchase_price');
  setVal(r.price, f.price != null ? f.price.toFixed(2) : '', 'price');
  setVal(r.notes, f.notes ?? '', 'notes');
  setVal(r.cmpInput, f.comparison_fragrance ?? '', 'comparison_fragrance');
  setVal(r.confSelect, f.comparison_confidence, 'comparison_confidence');
  setVal(r.nameInput, f.name, 'name');
  setVal(r.scent, f.scent_profile ?? '', 'scent_profile');
  setVal(r.amzUrl, f.amazon_url ?? '', 'amazon_url');

  const text = f.scent_profile ?? 'No description yet. Refresh the catalog to check for one, or write your own under “Edit catalog details”.';
  if (r.profile.textContent !== text) {
    r.profile.textContent = text;
    const long = text.length > PROFILE_PREVIEW_CHARS;
    r.profileToggle.hidden = !long;
    r.profileToggle.setAttribute('aria-expanded', 'false');
    r.profileToggle.textContent = 'Read full description';
    r.profile.classList.toggle('clamped', long);
  }
  r.profile.classList.toggle('muted', !f.scent_profile);

  r.source.replaceChildren(`${VERIFY_HELP[f.verification_status]} `);
  const href = safeHttpUrl(f.source_url);
  if (href) r.source.append(el('a', { href, target: '_blank', rel: 'noopener noreferrer', text: `Source: ${new URL(href).hostname.replace(/^www\./, '')}` }));

  const link = amazonLink(f);
  r.amzLink.href = link.href;
  r.amzLink.className = `amz-link ${link.kind}`;
  r.amzLabel.textContent = link.kind === 'listing' ? 'Your Amazon listing' : 'Search Amazon';
  r.amzLink.title = link.kind === 'listing' ? 'Your saved Amazon product page' : `Amazon search for “Rasasi ${f.name}” (no product link saved)`;

  const touched = lastTouched(f);
  r.meta.textContent = `Added ${shortDate(f.created_at)}. Updated ${shortDate(touched)}.${f.manual_fields.length ? ' Your catalog edits are protected from refreshes.' : ''}`;
}

/* ---------- Drawer open/close ---------- */

function setDetails(id: number, open?: boolean): void {
  const r = rows.get(id);
  if (!r) return;
  const next = open ?? r.details.hidden === true;
  if (next === !r.details.hidden) return;
  if (!next && r.details.contains(document.activeElement)) r.more.focus();
  r.details.hidden = !next;
  const f = state.get(id);
  if (next && f) r.photo.show(f);
  r.tbody.classList.toggle('open', next);
  r.nameBtn.setAttribute('aria-expanded', String(next));
  r.more.setAttribute('aria-expanded', String(next));
}

function removeFragrance(id: number): void {
  const f = state.get(id);
  if (!f) return;
  if (!window.confirm(`Delete ${f.name}? Its notes and purchase details will be removed. Catalog refreshes won’t add it back.`)) return;
  try {
    flush(id, true);
    const before = collection.snapshot();
    collection.delete(id);
    pending.delete(id);
    reloadFromCollection(false);
    afterPersonalSave();
    toast(`Deleted ${f.name}`, 'ok', { label: 'Undo', run: () => undo(before, `${f.name} restored`) });
  } catch (err) {
    toast(errorMessage(err, 'Delete failed.'), 'error');
  }
}

/* ================================================================== */
/* View: search / filter / sort                                       */
/* ================================================================== */

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

function compare(a: Fragrance, b: Fragrance): number {
  const dir = view.sortDir === 'asc' ? 1 : -1;
  const byName = collator.compare(a.name, b.name);
  switch (view.sortKey) {
    case 'purchased':
      return (Number(a.purchased) - Number(b.purchased)) * dir || byName;
    case 'comparison': {
      if (!a.comparison_fragrance !== !b.comparison_fragrance) return a.comparison_fragrance ? -1 : 1;
      return collator.compare(a.comparison_fragrance ?? '', b.comparison_fragrance ?? '') * dir || byName;
    }
    case 'price':
      if ((a.price == null) !== (b.price == null)) return a.price == null ? 1 : -1; // blanks last
      return ((a.price ?? 0) - (b.price ?? 0)) * dir || byName;
    case 'updated':
      return lastTouched(a).localeCompare(lastTouched(b)) * dir || byName;
    default:
      return byName * dir;
  }
}

function matches(f: Fragrance): boolean {
  if (view.filter === 'owned' && !f.purchased) return false;
  if (view.filter === 'unowned' && f.purchased) return false;
  if (view.filter === 'wishlist' && !isWished(f)) return false;
  if (!view.search) return true;
  const hay = `${f.name} ${f.comparison_fragrance ?? ''}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  return view.search.split(/\s+/).every((term) => hay.includes(term));
}

const emptyEl = byId<HTMLParagraphElement>('empty');
const countEl = byId<HTMLParagraphElement>('result-count');
const filterButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-filter]')];

const EMPTY_FILTER: Record<Filter, string> = {
  all: 'No fragrances yet. Add one or refresh the catalog.',
  owned: 'Nothing on your shelf yet. Check “Owned” on a fragrance to add it.',
  wishlist: 'Your wishlist is empty. Select the heart on a fragrance you want.',
  unowned: 'You own every fragrance on the list.',
};

function applyView(): void {
  deferredView = false;
  const list = [...state.values()].sort(compare);
  const typingInTable = table.contains(document.activeElement);
  let shown = 0;
  for (const f of list) {
    const r = rows.get(f.id) ?? buildRow(f);
    const visible = matches(f);
    r.tbody.hidden = !visible;
    if (visible) shown++;
    if (!typingInTable) table.append(r.tbody); // re-append in sorted order
    else if (!r.tbody.isConnected) table.append(r.tbody);
  }
  emptyEl.hidden = shown > 0;
  if (shown === 0) {
    emptyEl.textContent = state.size > 0 && view.search ? `Nothing matches “${view.search}”. Try a shorter search.` : EMPTY_FILTER[state.size === 0 ? 'all' : view.filter];
  }
  countEl.textContent = shown === state.size ? `${state.size} fragrances` : `Showing ${shown} of ${state.size} fragrances`;

  // Header + controls reflect current sort/filter
  for (const th of table.querySelectorAll<HTMLTableCellElement>('thead th')) {
    const btn = th.querySelector<HTMLButtonElement>('.sort-btn');
    if (!btn) continue;
    if (btn.dataset.sort === view.sortKey) th.setAttribute('aria-sort', view.sortDir === 'asc' ? 'ascending' : 'descending');
    else th.removeAttribute('aria-sort');
  }
  for (const b of filterButtons) {
    const on = b.dataset.filter === view.filter;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  const sortSelect = byId<HTMLSelectElement>('sort-select');
  const want = `${view.sortKey}:${view.sortDir}`;
  if ([...sortSelect.options].some((o) => o.value === want)) sortSelect.value = want;
}

/**
 * After ticking Owned, don't let a filter hide the record you're working in: wait until focus
 * leaves it. Counts and the shelf update immediately.
 */
let deferredView = false;
function applyViewWhenIdle(id: number): void {
  if (rows.get(id)?.tbody.contains(document.activeElement)) deferredView = true;
  else applyView();
}
function runDeferredView(): void {
  if (deferredView) applyView();
}

function setSort(key: SortKey, dir?: 'asc' | 'desc'): void {
  if (dir) view.sortDir = dir;
  else if (view.sortKey === key) view.sortDir = view.sortDir === 'asc' ? 'desc' : 'asc';
  else view.sortDir = key === 'purchased' || key === 'updated' ? 'desc' : 'asc';
  view.sortKey = key;
  prefs.set('hawas.sortKey', view.sortKey);
  prefs.set('hawas.sortDir', view.sortDir);
  applyView();
}

for (const btn of table.querySelectorAll<HTMLButtonElement>('.sort-btn')) {
  btn.addEventListener('click', () => setSort(btn.dataset.sort as SortKey));
}
byId<HTMLSelectElement>('sort-select').addEventListener('change', (e) => {
  const [key, dir] = (e.target as HTMLSelectElement).value.split(':') as [SortKey, 'asc' | 'desc'];
  setSort(key, dir);
});

function setFilter(filter: Filter): void {
  view.filter = filter;
  prefs.set('hawas.filter', view.filter);
  applyView();
}
filterButtons.forEach((b, i) => {
  b.addEventListener('click', () => setFilter(b.dataset.filter as Filter));
  // Radio group keyboard model: arrows move and select, Home/End jump.
  b.addEventListener('keydown', (e) => {
    const last = filterButtons.length - 1;
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const target = filterButtons[(to + filterButtons.length) % filterButtons.length];
    setFilter(target.dataset.filter as Filter);
    target.focus();
  });
});

let searchTimer = 0;
byId<HTMLInputElement>('search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const value = (e.target as HTMLInputElement).value;
  searchTimer = window.setTimeout(() => {
    view.search = value.trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    applyView();
  }, 120);
});

/* ================================================================== */
/* Summary: stats strip + shelf                                       */
/* ================================================================== */

function setStat(key: string, text: string): void {
  const node = document.querySelector<HTMLElement>(`[data-stat="${key}"]`);
  if (node) node.textContent = text;
}

const shelf = createShelf(revealRecord);

/** Never show $0.00 when nothing has a price: that would read as "free". */
const totalText = (t: MoneyTotal, count: number) => (count === 0 || t.missing < count ? usd(t.total) : '—');

function refreshSummary(): void {
  const list = [...state.values()].sort((a, b) => collator.compare(a.name, b.name));
  const s = computeStats(list);
  setStat('tracked', String(s.tracked));
  setStat('purchased', String(s.purchased));
  setStat('remaining', String(s.remaining));

  setStat('spent', totalText(s.spent, s.purchased));
  const spentNotes: string[] = [];
  if (s.spent.missing) spentNotes.push(s.spent.missing === s.purchased ? 'No prices entered yet' : `Incomplete: ${s.spent.missing} owned without a price`);
  if (s.spent.estimated) spentNotes.push(`${s.spent.estimated} using current price, not purchase price`);
  setStat('spent-note', spentNotes.join('. '));

  setStat('wishlistCost', s.wished ? totalText(s.wishlistCost, s.wished) : '—');
  setStat(
    'wishlistCost-note',
    !s.wished
      ? 'Select the heart on a fragrance you want'
      : `${s.wished} on your wishlist${s.wishlistCost.missing ? `, ${s.wishlistCost.missing} without a price` : ''}`,
  );

  shelf.render(list);
}

/** Clicking a bottle brings its record into view and opens it. */
function revealRecord(id: number): void {
  const r = rows.get(id);
  if (!r) return;
  if (r.tbody.hidden) {
    const search = byId<HTMLInputElement>('search');
    search.value = '';
    view.search = '';
    setFilter('all');
  }
  setDetails(id, true);
  r.tbody.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
  r.nameBtn.focus({ preventScroll: true });
}

/* ================================================================== */
/* Catalog refresh                                                    */
/* ================================================================== */

const refreshBtn = byId<HTMLButtonElement>('refresh-btn');
const refreshStatus = byId<HTMLParagraphElement>('refresh-status');
const panel = byId<HTMLElement>('refresh-panel');
const panelTitle = byId<HTMLElement>('refresh-panel-title');
const panelBody = byId<HTMLDivElement>('refresh-panel-body');
let localRun: { step: string | null } | null = null;
let refreshState: RefreshState = getRefreshState(collection, null);

function renderRefreshStatus(): void {
  const s = refreshState;
  const iconEl = refreshBtn.querySelector('.refresh-icon');
  iconEl?.classList.toggle('spin', s.running);
  refreshBtn.disabled = s.running;
  refreshBtn.setAttribute('aria-busy', String(s.running));
  refreshStatus.classList.remove('error');
  if (s.running) {
    refreshStatus.textContent = s.step ?? 'Checking for new releases…';
    return;
  }
  const parts: string[] = [];
  parts.push(s.lastSuccessAt ? `Catalog checked ${relativeTime(s.lastSuccessAt)}` : 'Catalog not checked yet');
  if (s.lastRun?.status === 'failed' && s.lastRun.completed_at) {
    parts.push(`last attempt failed ${relativeTime(s.lastRun.completed_at)}`);
    refreshStatus.classList.add('error');
  }
  refreshStatus.textContent = parts.join('; ');
  if (s.lastSuccessAt) refreshStatus.title = `Last successful refresh: ${new Date(s.lastSuccessAt).toLocaleString()}`;
}

function refreshTitle(status: SyncRecord['status'], added: number, updated: number): string {
  if (status === 'failed') return 'Couldn’t check for new releases. Your collection is unchanged.';
  const parts = [added === 0 ? 'No new releases.' : added === 1 ? '1 new release added.' : `${added} new releases added.`];
  if (updated) parts.push(`Catalog details updated for ${updated}.`);
  if (status === 'partial') parts.push('Some sources couldn’t be reached.');
  return parts.join(' ');
}

function showResults(run: SyncRecord, manual: boolean): void {
  const d = run.details;
  const added = d?.added ?? [];
  const updated = d?.updated ?? [];
  if (!manual && !added.length) return; // automatic checks only speak up about new releases

  panel.hidden = false;
  panel.classList.toggle('error', run.status === 'failed');
  panelTitle.textContent = refreshTitle(run.status, added.length, updated.length);
  panelBody.replaceChildren();
  if (added.length) {
    panelBody.append(el('p', { text: 'New fragrances:' }), el('ul', {}, added.map((n) => el('li', { text: n }))));
  }
  if (updated.length && manual) {
    const fieldNames: Record<string, string> = { scent_profile: 'description', source_url: 'source', verification_status: 'verification', comparison_fragrance: 'comparison', comparison_confidence: 'confidence' };
    panelBody.append(
      el('p', { text: 'Updated catalog details:' }),
      el('ul', {}, updated.map((u) => el('li', { text: `${u.name} (${u.fields.map((x) => fieldNames[x] ?? x).join(', ')})` }))),
    );
  }
  if (run.error_message) {
    panelBody.append(el('ul', {}, run.error_message.split(' | ').map((e) => el('li', { class: 'err', text: e }))));
  }
}

panel.querySelector('#refresh-panel-close')?.addEventListener('click', () => (panel.hidden = true));

/** Re-render from the saved collection (after a refresh, import, undo, or another tab's edit). */
function reloadFromCollection(highlightNew: boolean): void {
  const list = collection.list();
  const incoming = new Set(list.map((f) => f.id));
  for (const f of list) {
    const isNew = !state.has(f.id);
    state.set(f.id, f);
    if (rows.has(f.id)) syncRow(f);
    else {
      const r = buildRow(f);
      if (isNew && highlightNew) r.tbody.classList.add('fresh');
    }
  }
  for (const id of [...state.keys()]) {
    if (!incoming.has(id)) {
      state.delete(id);
      pending.delete(id);
      rows.get(id)?.tbody.remove();
      rows.delete(id);
    }
  }
  refreshSummary();
  applyView();
  renderDataStatus();
}

async function startRefresh(mode: 'auto' | 'manual'): Promise<void> {
  if (localRun) return;
  if (mode === 'auto') {
    if (!navigator.onLine || collection.readOnly) return;
    if (!shouldAutoRefresh(collection).run) return;
  }
  localRun = { step: 'Starting…' };
  refreshState = getRefreshState(collection, localRun);
  renderRefreshStatus();
  try {
    const out = await runRefresh(collection, {
      trigger: mode,
      onStep: (step) => {
        if (localRun) localRun.step = step;
        refreshState = getRefreshState(collection, localRun);
        renderRefreshStatus();
      },
    });
    localRun = null;
    if (out.kind === 'already_running') {
      if (mode === 'manual') toast('A refresh is already running in another tab.');
    } else {
      reloadFromCollection(true);
      const run = collection.lastSync();
      if (run) showResults(run, mode === 'manual');
    }
  } catch (err) {
    localRun = null;
    if (mode === 'manual') toast(errorMessage(err, 'Refresh failed.'), 'error');
  }
  refreshState = getRefreshState(collection, localRun);
  renderRefreshStatus();
}

refreshBtn.addEventListener('click', () => void startRefresh('manual'));
setInterval(() => {
  refreshState = getRefreshState(collection, localRun);
  renderRefreshStatus();
}, 60_000);

/* ================================================================== */
/* Add fragrance                                                      */
/* ================================================================== */

const addDialog = byId<HTMLDialogElement>('add-dialog');
const addForm = byId<HTMLFormElement>('add-form');
const addError = byId<HTMLParagraphElement>('add-error');

byId('add-btn').addEventListener('click', () => {
  addForm.reset();
  addError.textContent = '';
  addDialog.showModal();
});

byId('add-submit').addEventListener('click', () => {
  const data = new FormData(addForm);
  const get = (k: string) => String(data.get(k) ?? '').trim();
  const parsed = parseFragranceInput(
    {
      name: get('name'),
      comparison_fragrance: get('comparison_fragrance') || null,
      comparison_confidence: get('comparison_fragrance') ? get('comparison_confidence') : 'none',
      price: get('price') || null,
      amazon_url: get('amazon_url') || null,
      scent_profile: get('scent_profile') || null,
      notes: get('notes') || null,
    },
    { requireName: true },
  );
  if (!parsed.ok) {
    addError.textContent = parsed.error;
    return;
  }
  try {
    const f = collection.create({ ...parsed.value, name: parsed.value.name as string });
    addDialog.close();
    state.set(f.id, f);
    const r = buildRow(f);
    r.tbody.classList.add('fresh');
    refreshSummary();
    applyView();
    afterPersonalSave();
    if (!r.tbody.hidden) r.tbody.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'center' });
    toast(`Added ${f.name}`);
  } catch (err) {
    addError.textContent = errorMessage(err, 'Could not add fragrance.');
  }
});

/* ================================================================== */
/* Export                                                             */
/* ================================================================== */

const exportMenu = byId<HTMLDetailsElement>('export-menu');
document.addEventListener('click', (e) => {
  if (exportMenu.open && !exportMenu.contains(e.target as Node)) exportMenu.open = false;
});
exportMenu.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    exportMenu.open = false;
    exportMenu.querySelector('summary')?.focus();
  }
});

/** Read every photo in use. `missing` counts the ones this browser couldn't read. */
async function collectPhotos(): Promise<{ photos: Record<string, string>; missing: number }> {
  const photos: Record<string, string> = {};
  let missing = 0;
  for (const { photo_id: id } of collection.list()) {
    if (!id) continue;
    const data = await getPhoto(id).catch(() => null);
    if (data) photos[id] = data;
    else missing++;
  }
  return { photos, missing };
}

async function backupJson(): Promise<void> {
  flushAll();
  const { photos, missing } = await collectPhotos();
  download(`hawas-collection-${todayLocal()}.json`, JSON.stringify(collection.exportBackup(photos), null, 2), 'application/json');
  if (missing) {
    // Not a full backup, so the reminder stays.
    toast(`Backup downloaded without ${missing === 1 ? '1 photo' : `${missing} photos`} that couldn’t be read.`, 'error');
    return;
  }
  try {
    collection.markExported();
  } catch {
    /* the reminder just stays */
  }
  renderDataStatus();
  toast('Backup downloaded');
}

/** The lists people paste into messages. */
const LISTS = {
  owned: { title: 'My Hawas collection', copied: 'Owned list copied', empty: 'Nothing on your shelf yet.', has: (f: Fragrance) => f.purchased },
  wishlist: { title: 'My Hawas wishlist', copied: 'Wishlist copied', empty: 'Your wishlist is empty.', has: isWished },
  unowned: { title: 'Hawas I don’t own yet', copied: 'Not-owned list copied', empty: 'You own every fragrance on the list.', has: (f: Fragrance) => !f.purchased },
};
type ListKind = keyof typeof LISTS;

function listLine(f: Fragrance): string {
  const bits = [f.name];
  if (f.purchased && f.purchase_date) bits.push(`bought ${shortDate(`${f.purchase_date}T12:00:00`)}`);
  if (!f.purchased && f.comparison_fragrance) bits.push(`smells like ${f.comparison_fragrance}`);
  const price = f.purchased ? (f.purchase_price ?? f.price) : f.price;
  if (price != null) bits.push(usd(price));
  return `• ${bits.join(' · ')}`;
}

async function copyList(kind: ListKind): Promise<void> {
  const { title, copied, empty, has } = LISTS[kind];
  flushAll();
  const lines = collection.list().filter(has).map(listLine);
  if (!lines.length) return toast(empty, 'error');
  const text = `${title}\n${lines.join('\n')}\n`;
  try {
    await navigator.clipboard.writeText(text);
    toast(copied);
  } catch {
    download(`hawas-${kind}-${todayLocal()}.txt`, text, 'text/plain');
  }
}

for (const item of document.querySelectorAll<HTMLButtonElement>('[data-export]')) {
  item.addEventListener('click', () => {
    exportMenu.open = false;
    const kind = item.dataset.export;
    if (kind === 'json') void backupJson();
    else if (kind === 'csv') {
      flushAll();
      download(`hawas-collection-${todayLocal()}.csv`, toCsv(collection.list()), 'text/csv');
      toast('Spreadsheet downloaded');
    } else if (kind === 'owned' || kind === 'wishlist' || kind === 'unowned') void copyList(kind);
  });
}

/* ================================================================== */
/* Import                                                             */
/* ================================================================== */

const importDialog = byId<HTMLDialogElement>('import-dialog');
const importFile = byId<HTMLInputElement>('import-file');
const importError = byId<HTMLParagraphElement>('import-error');
let importPayload: { entries: ImportedFragrance[]; columns?: Set<keyof Fragrance>[]; photos?: Map<string, string> } | null = null;
/** Backups with photos run to several megabytes. */
const MAX_IMPORT_MB = 50;

byId('import-btn').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files?.[0];
  importFile.value = '';
  if (!file) return;
  importError.textContent = '';
  if (file.size > MAX_IMPORT_MB * 1_000_000) {
    toast(`${file.name} exceeds the ${MAX_IMPORT_MB} MB import limit.`, 'error');
    return;
  }
  const text = await file.text();
  const isCsv = /\.csv$/i.test(file.name) || (file.type === 'text/csv' && !text.trimStart().startsWith('{'));
  let when = '';
  if (isCsv) {
    const r = parseCsv(text);
    if (!r.ok) return toast(r.error, 'error');
    importPayload = r.value;
  } else {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return toast(`${file.name} isn’t a JSON backup or CSV spreadsheet.`, 'error');
    }
    const r = parseBackup(json);
    if (!r.ok) return toast(r.error, 'error');
    importPayload = { entries: r.value, photos: parseBackupPhotos(json) };
    const at = (json as { exported_at?: unknown }).exported_at;
    if (typeof at === 'string') when = `, exported ${shortDate(at)}`;
  }
  const photoCount = importPayload.photos?.size ?? 0;
  if (photoCount) when = `, ${photoCount} photo${photoCount === 1 ? '' : 's'}${when}`;
  byId('import-summary').textContent = `${file.name}: ${importPayload.entries.length} fragrances${when}${isCsv ? ' (spreadsheet: only included columns update matching entries)' : ''}.`;
  importDialog.showModal();
});

for (const btn of importDialog.querySelectorAll<HTMLButtonElement>('[data-import-mode]')) {
  btn.addEventListener('click', async () => {
    if (!importPayload) return;
    const { entries, columns, photos } = importPayload;
    const mode = btn.dataset.importMode === 'replace' ? 'replace' : 'merge';
    if (mode === 'replace' && !window.confirm('Replace your whole collection with this file? Anything not in the file will be removed.')) return;
    try {
      flushAll();
      if (photos) await savePhotos(photos); // first, so a fragrance never points at a photo that isn't there
      const before = collection.snapshot();
      const res = collection.importEntries(entries, mode, columns);
      importDialog.close();
      importPayload = null;
      reloadFromCollection(false);
      afterPersonalSave();
      toast(`Imported: ${res.inserted} added, ${res.updated} updated${res.removed ? `, ${res.removed} removed` : ''}`, 'ok', {
        label: 'Undo',
        run: () => undo(before, 'Import undone'),
      });
    } catch (err) {
      importError.textContent = errorMessage(err, 'Import failed.');
    }
  });
}

function undo(snap: CollectionData, message: string): void {
  try {
    collection.restore(snap);
    reloadFromCollection(false);
    toast(message);
  } catch (err) {
    toast(errorMessage(err, 'Undo failed.'), 'error');
  }
}

/* ================================================================== */
/* Keeping the data safe                                              */
/* ================================================================== */

const BACKUP_NUDGE_AFTER_MS = 3 * 86_400_000;
const SNOOZE_MS = 7 * 86_400_000;
const nudge = byId<HTMLElement>('backup-nudge');
const dataStatus = byId<HTMLParagraphElement>('data-status');
const alertEl = byId<HTMLElement>('storage-alert');
const warningEl = byId<HTMLElement>('storage-warning');
let persisted = false;
let askedPersist = false;

/** Ask the browser not to evict our data under storage pressure (Chrome grants this quietly). */
async function requestPersistence(): Promise<void> {
  if (askedPersist || !navigator.storage?.persist) return;
  askedPersist = true;
  try {
    persisted = (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch {
    persisted = false;
  }
  renderDataStatus();
}

function afterPersonalSave(): void {
  void requestPersistence();
  renderDataStatus();
}

function renderDataStatus(): void {
  // Hard problems first: these mean edits may not be kept.
  let problem = '';
  if (collection.loadIssue?.kind === 'newer') problem = 'This browser has tracker data from a newer version. Reload the page to load the latest version before editing.';
  else if (!storageAvailable) problem = 'This browser is blocking storage, often in a private window. Changes will be lost when you close the tab. Export a backup before leaving.';
  else if (collection.writeFailed) problem = 'Your browser could not save the last change (storage full or blocked). That change was rolled back. Export a backup of your saved collection now.';
  else if (collection.loadIssue?.kind === 'corrupt') problem = 'Your saved data could not be read, so the tracker started fresh. It tried to keep a copy in this browser. Import a backup if you have one.';
  warningEl.hidden = !problem;
  if (alertEl.textContent !== problem) alertEl.textContent = problem; // re-announce only on change

  const last = collection.lastExportAt;
  const since = collection.unbackedSince;
  dataStatus.replaceChildren(
    !storageAvailable
      ? 'Not saved: this browser is blocking storage. '
      : collection.writeFailed
        ? 'Your last change wasn’t saved. '
        : `Saved only in this browser${persisted ? ', protected from automatic cleanup' : ''}. `,
    last ? `Last backup ${relativeTime(last)}${since ? ', with changes since' : ''}.` : 'Not backed up yet.',
  );

  const snoozed = Number(prefs.get('hawas.nudgeSnoozedUntil') ?? 0) > Date.now();
  nudge.hidden = !(since && Date.now() - Date.parse(since) > BACKUP_NUDGE_AFTER_MS && !snoozed && !problem);
}

byId('nudge-backup').addEventListener('click', () => void backupJson());
byId('nudge-later').addEventListener('click', () => {
  prefs.set('hawas.nudgeSnoozedUntil', String(Date.now() + SNOOZE_MS));
  renderDataStatus();
});
byId('footer-backup').addEventListener('click', () => void backupJson());
byId('alert-backup').addEventListener('click', () => void backupJson());

// Another tab saved: adopt its data so this tab never writes over it.
window.addEventListener('storage', (e) => {
  if (e.key !== null && !e.key.startsWith('hawas.collection')) return;
  if (collection.syncFromStorage()) {
    reloadFromCollection(false);
    refreshState = getRefreshState(collection, localRun);
    renderRefreshStatus();
  }
});

/* ================================================================== */
/* Boot                                                               */
/* ================================================================== */

refreshSummary();
applyView();
renderRefreshStatus();
renderDataStatus();
void navigator.storage?.persisted?.().then((p) => {
  persisted = p;
  renderDataStatus();
});
// Auto-check: only refreshes if the catalog is older than 24 h.
void startRefresh('auto');

/** Clear out photos nothing uses, unless saved data we couldn't read might still refer to them. */
function tidyPhotos(): void {
  if (!storageAvailable || collection.readOnly) return;
  if (Object.keys(localStorage).some((key) => key.startsWith('hawas.collection.unreadable'))) return;
  collection.syncFromStorage();
  const inUse = new Set(collection.list().flatMap((f) => f.photo_id ?? []));
  void prunePhotos(inUse).catch(() => {});
}
tidyPhotos();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  void navigator.serviceWorker.register('/sw.js').catch(() => {});
}
