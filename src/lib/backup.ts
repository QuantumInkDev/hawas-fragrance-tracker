import { BACKUP_FORMAT } from './collection';
import { catalogKey } from './names';
import { isPhotoId, isPhotoData } from './photos';
import { parseFragranceInput } from './validate';
import type { Result } from './validate';
import { CATALOG_FIELDS } from './types';
import type { CatalogField, ComparisonConfidence, Fragrance, ImportedFragrance, PriceSource, VerificationStatus } from './types';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const optString = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const isoOr = (v: unknown, fallback: string): string => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : fallback);

const MAX_ENTRIES = 5000;

/**
 * Turn one untrusted record into a Fragrance. Everything goes through the same validation as
 * UI edits, so a hand-edited or malicious file can't inject bad data.
 */
function normalizeEntry(raw: Record<string, unknown>, label: string, now: string, photos: ReadonlyMap<string, string> = new Map()): Result<ImportedFragrance> {
  const editable = {
    name: raw.name,
    comparison_fragrance: raw.comparison_fragrance ?? null,
    comparison_confidence: raw.comparison_confidence ?? (raw.comparison_fragrance ? 'unconfirmed' : 'none'),
    scent_profile: raw.scent_profile ?? null,
    price: raw.price ?? null,
    amazon_url: raw.amazon_url ?? null,
    purchased: raw.purchased === true || raw.purchased === 1,
    purchase_date: raw.purchase_date ?? null,
    purchase_price: raw.purchase_price ?? null,
    notes: raw.notes ?? null,
    verification_status: raw.verification_status ?? 'unverified',
    source_url: raw.source_url ?? null,
  };
  const parsed = parseFragranceInput(editable, { requireName: true });
  if (!parsed.ok) return { ok: false, error: `${label} (${String(raw.name ?? '?')}): ${parsed.error}` };
  const v = parsed.value;
  const manual = Array.isArray(raw.manual_fields)
    ? raw.manual_fields.filter((f): f is CatalogField => (CATALOG_FIELDS as readonly unknown[]).includes(f))
    : [];
  const priceSource: PriceSource | null = raw.price_source === 'manual' || raw.price_source === 'api' ? raw.price_source : v.price != null ? 'manual' : null;
  return {
    ok: true,
    value: {
      id: 0,
      brand: optString(raw.brand) ?? 'Rasasi',
      name: v.name as string,
      catalog_key: catalogKey(v.name as string),
      comparison_fragrance: v.comparison_fragrance ?? null,
      comparison_confidence: v.comparison_confidence ?? 'unconfirmed',
      scent_profile: v.scent_profile ?? null,
      price: v.price ?? null,
      price_source: v.price != null ? priceSource : null,
      price_updated_at: v.price != null ? isoOr(raw.price_updated_at, now) : null,
      amazon_url: v.amazon_url ?? null,
      purchased: v.purchased ?? false,
      purchase_date: v.purchase_date ?? null,
      purchase_price: v.purchase_price ?? null,
      notes: v.notes ?? null,
      ...(typeof raw.wishlist === 'boolean' && { wishlist: raw.wishlist }),
      ...photoRef(raw.photo_id, photos),
      verification_status: v.verification_status ?? 'unverified',
      source_url: v.source_url ?? null,
      catalog_source: optString(raw.catalog_source),
      manual_fields: manual,
      created_at: isoOr(raw.created_at, now),
      updated_at: isoOr(raw.updated_at, now),
      last_checked_at: typeof raw.last_checked_at === 'string' ? isoOr(raw.last_checked_at, now) : null,
    },
  };
}

/** Only link a photo the file really contains; an unusable reference leaves the saved photo alone. */
function photoRef(id: unknown, photos: ReadonlyMap<string, string>): Pick<ImportedFragrance, 'photo_id'> {
  if (id === null) return { photo_id: null };
  return isPhotoId(id) && photos.has(id) ? { photo_id: id } : {};
}

/** The photos in a backup. Anything that isn't a plain image data URL is dropped. */
export function parseBackupPhotos(input: unknown): Map<string, string> {
  const photos = new Map<string, string>();
  if (!isRecord(input) || !isRecord(input.photos)) return photos;
  for (const [id, data] of Object.entries(input.photos)) {
    if (photos.size >= MAX_ENTRIES) break;
    if (isPhotoId(id) && isPhotoData(data)) photos.set(id, data);
  }
  return photos;
}

function rejectDuplicates(list: ImportedFragrance[]): string | null {
  const seen = new Set<string>();
  for (const f of list) {
    const k = `${f.brand}\u0000${f.catalog_key}`;
    if (seen.has(k)) return `Duplicate entry "${f.name}".`;
    seen.add(k);
  }
  return null;
}

/** Validate a JSON backup (this app's export, including ones from the earlier SQLite version). */
export function parseBackup(input: unknown): Result<ImportedFragrance[]> {
  if (!isRecord(input)) return { ok: false, error: 'Backup must be a JSON object.' };
  if (input.format !== BACKUP_FORMAT) return { ok: false, error: `Not a Hawas tracker backup (format "${String(input.format)}").` };
  if (!Array.isArray(input.fragrances)) return { ok: false, error: 'Backup has no "fragrances" list.' };
  if (input.fragrances.length > MAX_ENTRIES) return { ok: false, error: 'Backup is unexpectedly large.' };
  const now = new Date().toISOString();
  const photos = parseBackupPhotos(input);
  const out: ImportedFragrance[] = [];
  for (const [i, raw] of input.fragrances.entries()) {
    if (!isRecord(raw)) return { ok: false, error: `Entry ${i + 1} is not an object.` };
    const r = normalizeEntry(raw, `Entry ${i + 1}`, now, photos);
    if (!r.ok) return r;
    out.push(r.value);
  }
  const dup = rejectDuplicates(out);
  return dup ? { ok: false, error: dup } : { ok: true, value: out };
}

/* ------------------------------------------------------------------ */
/* CSV (spreadsheet) export / import                                   */
/* ------------------------------------------------------------------ */

const CONF_LABELS: Record<ComparisonConfidence, string> = { community: 'Widely cited', disputed: 'Disputed', unconfirmed: 'Unconfirmed', none: 'None' };
const VERIFY_LABELS: Record<VerificationStatus, string> = { verified: 'Official listing', third_party: 'Retailer listing', unverified: 'Unverified' };

type Column = { header: string; field: keyof Fragrance; out: (f: Fragrance) => string; in?: (s: string) => unknown };

const money = (n: number | null) => (n == null ? '' : n.toFixed(2));
const fromLabel = <T extends string>(labels: Record<T, string>) => (s: string): unknown => {
  const t = s.trim().toLowerCase();
  if (!t) return undefined;
  const hit = (Object.entries(labels) as [T, string][]).find(([k, label]) => k === t || label.toLowerCase() === t);
  return hit ? hit[0] : s; // unknown text → validation reports it
};

const isYes = (s: string) => /^(y|yes|true|1|x|owned|✓)$/i.test(s.trim());

const COLUMNS: Column[] = [
  { header: 'Name', field: 'name', out: (f) => f.name },
  { header: 'Owned', field: 'purchased', out: (f) => (f.purchased ? 'Yes' : 'No'), in: isYes },
  { header: 'Wishlist', field: 'wishlist', out: (f) => (f.wishlist ? 'Yes' : 'No'), in: isYes },
  { header: 'Purchase date', field: 'purchase_date', out: (f) => f.purchase_date ?? '' },
  { header: 'Purchase price (USD)', field: 'purchase_price', out: (f) => money(f.purchase_price) },
  { header: 'Price (USD)', field: 'price', out: (f) => money(f.price) },
  { header: 'Smells like', field: 'comparison_fragrance', out: (f) => f.comparison_fragrance ?? '' },
  { header: 'Comparison confidence', field: 'comparison_confidence', out: (f) => CONF_LABELS[f.comparison_confidence], in: fromLabel(CONF_LABELS) },
  { header: 'Amazon URL', field: 'amazon_url', out: (f) => f.amazon_url ?? '' },
  { header: 'My notes', field: 'notes', out: (f) => f.notes ?? '' },
  { header: 'Scent profile', field: 'scent_profile', out: (f) => f.scent_profile ?? '' },
  { header: 'Listing', field: 'verification_status', out: (f) => VERIFY_LABELS[f.verification_status], in: fromLabel(VERIFY_LABELS) },
  { header: 'Source URL', field: 'source_url', out: (f) => f.source_url ?? '' },
  { header: 'Brand', field: 'brand', out: (f) => f.brand },
];
/** Exported for reference but never imported (derived). */
const EXPORT_ONLY = [{ header: 'Last updated', out: (f: Fragrance) => f.updated_at.slice(0, 10) }];

/** Spreadsheets run cells starting with these as formulas; prefix them so they stay text. */
const FORMULA_START = /^[=+\-@\t\r]/;

function csvCell(value: string): string {
  const v = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(list: readonly Fragrance[]): string {
  const headers = [...COLUMNS.map((c) => c.header), ...EXPORT_ONLY.map((c) => c.header)];
  const lines = [headers.map(csvCell).join(',')];
  for (const f of list) lines.push([...COLUMNS.map((c) => c.out(f)), ...EXPORT_ONLY.map((c) => c.out(f))].map(csvCell).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n'; // BOM so Excel reads UTF-8
}

/** RFC 4180 parser (quoted fields, embedded commas/newlines, CRLF). */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const normHeader = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export interface CsvImport {
  entries: ImportedFragrance[];
  /** Per row, the fields that had a value to apply. Only these change an existing fragrance. */
  columns: Set<keyof Fragrance>[];
}

export function parseCsv(text: string): Result<CsvImport> {
  const rows = parseCsvRows(text);
  if (rows.length === 0) return { ok: false, error: 'The spreadsheet is empty.' };
  if (rows.length - 1 > MAX_ENTRIES) return { ok: false, error: 'The spreadsheet is unexpectedly large.' };

  const byHeader = new Map<string, Column>();
  for (const c of COLUMNS) {
    byHeader.set(normHeader(c.header), c);
    byHeader.set(normHeader(c.field), c);
  }
  for (const [alias, field] of [['fragrance name', 'name'], ['purchased', 'purchased'], ['notes', 'notes'], ['amazon', 'amazon_url'], ['price', 'price']] as const) {
    byHeader.set(alias, COLUMNS.find((c) => c.field === field) as Column);
  }
  const ignored = new Set(EXPORT_ONLY.map((c) => normHeader(c.header)));
  const header = rows[0].map((h) => byHeader.get(normHeader(h)) ?? null);
  const unknown = rows[0].filter((h, i) => !header[i] && !ignored.has(normHeader(h)) && h.trim());
  if (unknown.length) return { ok: false, error: `Unrecognized column${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}.` };
  if (!header.some((c) => c?.field === 'name')) return { ok: false, error: 'The spreadsheet needs a "Name" column.' };

  const now = new Date().toISOString();
  const entries: ImportedFragrance[] = [];
  const columns: Set<keyof Fragrance>[] = [];
  for (let r = 1; r < rows.length; r++) {
    const raw: Record<string, unknown> = {};
    const present = new Set<keyof Fragrance>();
    header.forEach((col, i) => {
      if (!col) return;
      let cell = (rows[r][i] ?? '').trim();
      if (cell.startsWith("'") && FORMULA_START.test(cell.slice(1))) cell = cell.slice(1);
      const value = col.in ? col.in(cell) : cell === '' ? null : cell;
      if (value === undefined) return; // blank choice cell: leave as is
      raw[col.field] = value;
      present.add(col.field);
    });
    const e = normalizeEntry(raw, `Row ${r + 1}`, now);
    if (!e.ok) return e;
    entries.push(e.value);
    columns.push(present);
  }
  const dup = rejectDuplicates(entries);
  return dup ? { ok: false, error: dup } : { ok: true, value: { entries, columns } };
}
