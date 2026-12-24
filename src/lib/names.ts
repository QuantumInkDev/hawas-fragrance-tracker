/**
 * Name normalisation used to match fragrances across sources
 * ("HAWAS ICE EDP 100 ml", "Rasasi Hawas Ice", "Hawas Ice" → "hawas ice").
 */

const NOISE = [
  /\brasasi\b/g,
  /\bim\b(?=\s+hawas)/g, // "IM Rasasi Hawas ..." (imrasasi.com)
  /\beau de (parfum|toilette)\b/g,
  /\bextrait( de parfum)?\b/g,
  /\bed[pt]\b/g,
  /\bspray\b/g,
  /\b\d+(\.\d+)?\s?(ml|oz)\b/g,
  /\(?limited edition\)?/g,
  /\bunisex\b/g,
];

/** Aliases for listings whose titles differ from the canonical name. Keys are normalised. */
const ALIASES: Record<string, string> = {
  hawas: 'hawas for him',
  'hawas men': 'hawas for him',
  'hawas him': 'hawas for him',
  'hawas her': 'hawas for her',
  'hawas for men': 'hawas for him',
  'hawas for him original': 'hawas for him',
  'hawas women': 'hawas for her',
  'hawas for women': 'hawas for her',
  'hawas eclat': 'hawas for her eclat',
  'hawas eclat for women': 'hawas for her eclat',
  'hawas eclat for her': 'hawas for her eclat',
  'hawas for him boa': 'hawas boa',
};

const BASE_NAMES = new Set(['hawas for him', 'hawas for her']);

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Canonical matching key for a fragrance name. */
export function catalogKey(name: string): string {
  let s = stripAccents(name).toLowerCase();
  s = s.replace(/&/g, ' and ');
  for (const re of NOISE) s = s.replace(re, ' ');
  s = s.replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  if (ALIASES[s]) return ALIASES[s];
  // "Hawas Atlantis for Him" → "hawas atlantis" (but keep the base "Hawas for Him/Her")
  if (!BASE_NAMES.has(s)) {
    const stripped = s.replace(/\s+for (him|her|men|women)$/, '');
    if (stripped !== s && stripped.split(' ').length >= 2) s = stripped;
  }
  return ALIASES[s] ?? s;
}

/** Tidy a raw retailer title into a display name: "HAWAS ROUGE EDP" → "Hawas Rouge". */
export function displayName(raw: string): string {
  let s = raw;
  s = s.replace(/^\s*(im\s+)?rasasi\s+/i, '');
  s = s.replace(/\b(eau de (parfum|toilette)|ed[pt])\b/gi, '');
  s = s.replace(/\b\d+(\.\d+)?\s?(ml|oz)\b/gi, '');
  s = s.replace(/\s+-\s+/g, ' ').replace(/\s+/g, ' ').trim();
  const isShouty = s === s.toUpperCase();
  if (isShouty) {
    s = s
      .toLowerCase()
      .replace(/(^|[\s(/-])([a-z])/g, (_m, pre: string, ch: string) => pre + ch.toUpperCase());
  }
  return s;
}
