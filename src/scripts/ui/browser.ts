import { MemoryStorage } from '../../lib/collection';
import type { StorageLike } from '../../lib/collection';
import { el } from './dom';

export const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
/** Below 900 px each fragrance is a card instead of a table row. */
export const cardLayout = window.matchMedia('(max-width: 899px)');

/** View preferences (sort, filter). Losing these is harmless. */
export const prefs = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* storage unavailable: preferences just won't persist */
    }
  },
};

/** localStorage, or memory when the browser blocks it (some private modes). */
export function browserStorage(): { storage: StorageLike; persistent: boolean } {
  try {
    const probe = '__hawas_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return { storage: localStorage, persistent: true };
  } catch {
    return { storage: new MemoryStorage(), persistent: false };
  }
}

export function download(filename: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
