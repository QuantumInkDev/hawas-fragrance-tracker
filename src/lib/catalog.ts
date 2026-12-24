/**
 * Catalog providers. Each one returns the Hawas fragrances it can see, and the refresh merges
 * them into the collection. They run in the browser, so a source has to allow cross-origin
 * reads, and its origin has to be listed under `connect-src` in vercel.json.
 *
 * Only openly published data is used. Shopify storefronts publish `/products.json`, and the
 * official Rasasi store's robots.txt allows it. To add a source, implement `CatalogProvider`
 * and register it at the bottom of this file.
 */
import { displayName } from './names';
import type { ComparisonConfidence } from './types';

export interface CatalogItem {
  brand: string;
  name: string;
  source_url: string;
  scent_profile?: string | null;
  comparison_fragrance?: string | null;
  comparison_confidence?: ComparisonConfidence;
}

export interface CatalogProvider {
  id: string;
  label: string;
  /**
   * `official`  – brand-owned listing: confirms a product exists and may add new fragrances.
   * `reference` – third-party data: may update descriptions/comparisons of known fragrances only.
   */
  trust: 'official' | 'reference';
  fetchItems(signal?: AbortSignal): Promise<CatalogItem[]>;
}

const HTTP_TIMEOUT_MS = 20_000;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…' };

export function htmlToText(html: string, maxLength = 1500): string {
  let s = html
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, ' ')
    .replace(/<\s*(br|\/p|\/li|\/h[1-6]|\/div)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
  s = s
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/^product overview\s*\n?/i, '');
  if (s.length > maxLength) {
    const cut = s.slice(0, maxLength);
    const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
    s = (lastStop > maxLength * 0.5 ? cut.slice(0, lastStop + 1) : cut.trimEnd() + '…').trim();
  }
  return s;
}

/** Bundles, gift sets, minis etc. are not separate fragrances. */
const NON_FRAGRANCE = /\b(gift\s*set|duo|trio|discovery|travel|bundle|sample|tester|miniature|mini|set|collection|body\s*(spray|mist|lotion)|deo(dorant)?|shower|hair\s*mist|lotion|candle|refill)\b/i;
const NON_FRAGRANCE_TYPES = new Set(['gift set', 'bundle', 'discovery set', 'sample', 'accessories']);

export function isStandaloneHawasFragrance(title: string, productType = ''): boolean {
  if (!/\bhawas\b/i.test(title)) return false;
  if (NON_FRAGRANCE_TYPES.has(productType.trim().toLowerCase())) return false;
  // "Hawas For Him - Boa (Limited Edition)" is a real fragrance; strip the parenthetical before testing.
  return !NON_FRAGRANCE.test(title.replace(/\(.*?\)/g, ''));
}

/* ------------------------------------------------------------------ */
/* Shopify storefront provider                                         */
/* ------------------------------------------------------------------ */

interface ShopifyProduct {
  title: string;
  handle: string;
  body_html: string | null;
  product_type?: string;
}

function isShopifyProducts(v: unknown): v is { products: ShopifyProduct[] } {
  return (
    typeof v === 'object' &&
    v !== null &&
    Array.isArray((v as { products?: unknown }).products) &&
    (v as { products: unknown[] }).products.every(
      (p) => typeof p === 'object' && p !== null && typeof (p as ShopifyProduct).title === 'string' && typeof (p as ShopifyProduct).handle === 'string',
    )
  );
}

export class ShopifyCatalogProvider implements CatalogProvider {
  readonly trust = 'official' as const;
  constructor(
    readonly id: string,
    readonly label: string,
    private readonly baseUrl: string,
    private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init),
    private readonly maxPages = 5,
  ) {}

  async fetchItems(signal?: AbortSignal): Promise<CatalogItem[]> {
    const items: CatalogItem[] = [];
    for (let page = 1; page <= this.maxPages; page++) {
      const url = `${this.baseUrl}/products.json?limit=250&page=${page}`;
      // Only CORS-safelisted headers, so the browser sends a simple request (no preflight).
      const res = await this.fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: signal ?? AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`${this.label}: HTTP ${res.status} for ${url}`);
      const type = res.headers.get('content-type') ?? '';
      if (!type.includes('json')) throw new Error(`${this.label}: expected JSON but got "${type || 'unknown'}"`);
      const data: unknown = await res.json();
      if (!isShopifyProducts(data)) throw new Error(`${this.label}: unexpected response shape`);
      if (data.products.length === 0) break;
      for (const p of data.products) {
        if (!isStandaloneHawasFragrance(p.title, p.product_type)) continue;
        const description = p.body_html ? htmlToText(p.body_html) : '';
        items.push({
          brand: 'Rasasi',
          name: displayName(p.title),
          source_url: `${this.baseUrl}/products/${encodeURIComponent(p.handle)}`,
          scent_profile: description || null,
        });
      }
      if (data.products.length < 250) break;
    }
    return items;
  }
}

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */

const REGISTRY: Record<string, (f: FetchLike) => CatalogProvider> = {
  'rasasi-store': (f) => new ShopifyCatalogProvider('rasasi-store', 'Rasasi Store (official)', 'https://rasasistore.com', f),
};

/** All registered providers, in priority order (the first to list a fragrance wins). */
export function getDefaultProviders(fetchImpl: FetchLike = (input, init) => fetch(input, init)): CatalogProvider[] {
  return Object.values(REGISTRY).map((make) => make(fetchImpl));
}
