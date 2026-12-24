import type { CatalogItem, CatalogProvider } from '../src/lib/catalog';
import { Collection, MemoryStorage } from '../src/lib/collection';

/** A fresh, seeded collection on in-memory storage (one "browser"). */
export function fresh(storage = new MemoryStorage()): Collection {
  return new Collection(storage).load();
}

export function fakeProvider(
  items: CatalogItem[] | (() => Promise<CatalogItem[]>),
  opts: { id?: string; trust?: 'official' | 'reference' } = {},
): CatalogProvider {
  return {
    id: opts.id ?? 'fake',
    label: `Fake ${opts.id ?? 'provider'}`,
    trust: opts.trust ?? 'official',
    fetchItems: typeof items === 'function' ? items : async () => items,
  };
}

export function failingProvider(message = 'network down'): CatalogProvider {
  return { id: 'broken', label: 'Broken source', trust: 'official', fetchItems: async () => { throw new Error(message); } };
}
