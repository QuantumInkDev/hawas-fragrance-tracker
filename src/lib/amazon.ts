const AMAZON_HOST = /^(?:www\.|smile\.)?amazon\.(?:com|ca|co\.uk|de|fr|it|es|nl|se|pl|com\.au|com\.mx|com\.br|co\.jp|in|ae|sa|sg|com\.tr|eg|com\.be)$/i;
const SHORT_HOSTS = new Set(['amzn.to', 'a.co', 'amzn.com']);

/** True for https Amazon product/short links. Rejects lookalike domains and non-https schemes. */
export function isValidAmazonUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return AMAZON_HOST.test(host) || SHORT_HOSTS.has(host);
}

export function amazonSearchUrl(name: string, brand = 'Rasasi'): string {
  const q = `${brand} ${name.replace(/\(.*?\)/g, '')}`.replace(/\s+/g, ' ').trim();
  return `https://www.amazon.com/s?k=${encodeURIComponent(q)}`;
}

export interface AmazonLink {
  href: string;
  kind: 'listing' | 'search';
}

export function amazonLink(f: { name: string; brand: string; amazon_url: string | null }): AmazonLink {
  if (f.amazon_url && isValidAmazonUrl(f.amazon_url)) return { href: f.amazon_url, kind: 'listing' };
  return { href: amazonSearchUrl(f.name, f.brand), kind: 'search' };
}
