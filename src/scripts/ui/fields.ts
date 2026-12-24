/** Form fields: reading what was typed, and showing hints and errors next to it. */
import { isValidAmazonUrl } from '../../lib/amazon';
import { el } from './dom';

/* Field parsers: return the value to save, or an error string. */
export type Parsed = { ok: true; value: string | number | null } | { ok: false; error: string };
export const parsers = {
  text: (v: string): Parsed => ({ ok: true, value: v.trim() === '' ? null : v.trim() }),
  requiredText: (v: string): Parsed => (v.trim() ? { ok: true, value: v.trim() } : { ok: false, error: 'Name can’t be empty.' }),
  money: (v: string): Parsed => {
    const s = v.replace(/[$,\s]/g, '');
    if (s === '') return { ok: true, value: null };
    const n = Number(s);
    if (!Number.isFinite(n) || n < 0 || n > 100000) return { ok: false, error: 'Enter a price from 0 to 100,000, such as 49.99.' };
    return { ok: true, value: Math.round(n * 100) / 100 };
  },
  amazon: (v: string): Parsed => {
    const s = v.trim();
    if (s === '') return { ok: true, value: null };
    return isValidAmazonUrl(s) ? { ok: true, value: s } : { ok: false, error: 'Use an HTTPS Amazon link, such as https://www.amazon.com/dp/…' };
  },
  date: (v: string): Parsed => ({ ok: true, value: v || null }),
};

export type FieldInput = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
let errorSeq = 0;
const errorSlots = new WeakMap<FieldInput, HTMLSpanElement>();

/** The inline error message for a field, linked with aria-describedby. */
export function errorSlot(input: FieldInput): HTMLSpanElement {
  let slot = errorSlots.get(input);
  if (!slot) {
    slot = el('span', { class: 'field-error', id: `field-error-${++errorSeq}` });
    errorSlots.set(input, slot);
    describe(input, slot.id);
  }
  return slot;
}

function describe(input: HTMLElement, id: string): void {
  const ids = new Set((input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean));
  ids.add(id);
  input.setAttribute('aria-describedby', [...ids].join(' '));
}

export function clearFieldError(input: FieldInput): void {
  input.removeAttribute('aria-invalid');
  errorSlot(input).textContent = '';
}

/** A labelled field with an optional hint and its inline error slot. */
export function fieldBlock(text: string, input: FieldInput, opts: { hint?: string; cls?: string } = {}): HTMLLabelElement {
  const parts: (Node | string)[] = [text, input];
  if (opts.hint) {
    const hint = el('span', { class: 'hint', id: `field-hint-${++errorSeq}`, text: opts.hint });
    describe(input, hint.id);
    parts.push(hint);
  }
  parts.push(errorSlot(input));
  return el('label', { class: `label ${opts.cls ?? ''}` }, parts);
}
