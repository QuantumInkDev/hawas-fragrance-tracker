import { isValidAmazonUrl } from './amazon';
import { isPhotoId } from './photos';
import type { FragranceInput } from './collection';
import { COMPARISON_CONFIDENCE, VERIFICATION_STATUS } from './types';
import type { ComparisonConfidence, VerificationStatus } from './types';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function text(v: unknown, field: string, max: number, required = false): Result<string | null> {
  if (v === null || (typeof v === 'string' && v.trim() === '')) {
    return required ? { ok: false, error: `${field} is required.` } : { ok: true, value: null };
  }
  if (typeof v !== 'string') return { ok: false, error: `${field} must be text.` };
  // Strip control characters except newlines/tabs.
  const clean = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (clean.length > max) return { ok: false, error: `${field} must be ${max} characters or fewer.` };
  return { ok: true, value: clean };
}

function money(v: unknown, field: string): Result<number | null> {
  if (v === null || v === '') return { ok: true, value: null };
  const n = typeof v === 'string' ? Number(v.replace(/[$,\s]/g, '')) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return { ok: false, error: `${field} must be a number.` };
  if (n < 0 || n > 100_000) return { ok: false, error: `${field} must be between 0 and 100,000.` };
  return { ok: true, value: Math.round(n * 100) / 100 };
}

export function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function date(v: unknown, field: string): Result<string | null> {
  if (v === null || v === '') return { ok: true, value: null };
  if (typeof v !== 'string' || !isValidIsoDate(v)) return { ok: false, error: `${field} must be a date (YYYY-MM-DD).` };
  if (v < '1980-01-01') return { ok: false, error: `${field} looks too early.` };
  return { ok: true, value: v };
}

function httpUrl(v: unknown, field: string): Result<string | null> {
  const t = text(v, field, 2000);
  if (!t.ok || t.value === null) return t;
  try {
    const u = new URL(t.value);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('scheme');
  } catch {
    return { ok: false, error: `${field} must be a valid http(s) URL.` };
  }
  return t;
}

const LIMITS = { name: 120, comparison: 300, scent: 4000, notes: 5000 } as const;

/**
 * Validate an edit/create payload. Unknown keys are rejected so typos don't silently do nothing.
 */
export function parseFragranceInput(body: unknown, { requireName = false } = {}): Result<FragranceInput> {
  if (!isRecord(body)) return { ok: false, error: 'Expected a JSON object.' };
  const out: FragranceInput = {};
  const allowed = new Set([
    'name', 'comparison_fragrance', 'comparison_confidence', 'scent_profile', 'price', 'amazon_url', 'purchased',
    'purchase_date', 'purchase_price', 'notes', 'wishlist', 'photo_id', 'verification_status', 'source_url',
  ]);
  for (const k of Object.keys(body)) if (!allowed.has(k)) return { ok: false, error: `Unknown field "${k}".` };

  if ('name' in body || requireName) {
    const r = text(body.name, 'Name', LIMITS.name, true);
    if (!r.ok) return r;
    out.name = r.value as string;
  }
  if ('comparison_fragrance' in body) {
    const r = text(body.comparison_fragrance, 'Comparison', LIMITS.comparison);
    if (!r.ok) return r;
    out.comparison_fragrance = r.value;
  }
  if ('comparison_confidence' in body) {
    if (!COMPARISON_CONFIDENCE.includes(body.comparison_confidence as ComparisonConfidence)) {
      return { ok: false, error: 'Invalid comparison confidence.' };
    }
    out.comparison_confidence = body.comparison_confidence as ComparisonConfidence;
  }
  if ('verification_status' in body) {
    if (!VERIFICATION_STATUS.includes(body.verification_status as VerificationStatus)) {
      return { ok: false, error: 'Invalid verification status.' };
    }
    out.verification_status = body.verification_status as VerificationStatus;
  }
  if ('scent_profile' in body) {
    const r = text(body.scent_profile, 'Scent profile', LIMITS.scent);
    if (!r.ok) return r;
    out.scent_profile = r.value;
  }
  if ('notes' in body) {
    const r = text(body.notes, 'Notes', LIMITS.notes);
    if (!r.ok) return r;
    out.notes = r.value;
  }
  if ('price' in body) {
    const r = money(body.price, 'Price');
    if (!r.ok) return r;
    out.price = r.value;
  }
  if ('purchase_price' in body) {
    const r = money(body.purchase_price, 'Purchase price');
    if (!r.ok) return r;
    out.purchase_price = r.value;
  }
  if ('purchase_date' in body) {
    const r = date(body.purchase_date, 'Purchase date');
    if (!r.ok) return r;
    out.purchase_date = r.value;
  }
  if ('purchased' in body) {
    if (typeof body.purchased !== 'boolean') return { ok: false, error: 'Purchased must be true or false.' };
    out.purchased = body.purchased;
  }
  if ('wishlist' in body) {
    if (typeof body.wishlist !== 'boolean') return { ok: false, error: 'Wishlist must be true or false.' };
    out.wishlist = body.wishlist;
  }
  if ('photo_id' in body) {
    if (body.photo_id !== null && !isPhotoId(body.photo_id)) return { ok: false, error: 'Invalid photo reference.' };
    out.photo_id = body.photo_id;
  }
  if ('amazon_url' in body) {
    const r = text(body.amazon_url, 'Amazon URL', 2000);
    if (!r.ok) return r;
    if (r.value !== null && !isValidAmazonUrl(r.value)) {
      return { ok: false, error: 'Amazon URL must be an https link on an Amazon domain (e.g. amazon.com or amzn.to).' };
    }
    out.amazon_url = r.value;
  }
  if ('source_url' in body) {
    const r = httpUrl(body.source_url, 'Source URL');
    if (!r.ok) return r;
    out.source_url = r.value;
  }
  return { ok: true, value: out };
}
