import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SEED_FRAGRANCES } from '../src/data/seed';
import { Collection, DATA_VERSION, DuplicateNameError, MemoryStorage, STORAGE_KEY, StorageError } from '../src/lib/collection';
import { catalogKey } from '../src/lib/names';
import { fresh } from './helpers';

const key = (c: Collection, name: string) => c.findByKey('Rasasi', catalogKey(name));

test('seeds all 38 fragrances once, without duplicates', () => {
  assert.equal(SEED_FRAGRANCES.length, 38);
  const c = fresh();
  const all = c.list();
  assert.equal(all.length, 38);
  assert.equal(new Set(all.map((f) => f.catalog_key)).size, 38, 'catalog keys are unique');
  assert.ok(all.every((f) => !f.purchased && f.price === null && f.notes === null));
});

test('data persists across reloads and seeding never resets or duplicates', () => {
  const storage = new MemoryStorage();
  const c = fresh(storage);
  const ice = key(c, 'Hawas Ice');
  assert.ok(ice);
  c.update(ice.id, { purchased: true, purchase_date: '2026-11-01', price: 39.99, notes: 'Summer staple', amazon_url: 'https://www.amazon.com/dp/B01ABCDEF' });
  c.delete(key(c, 'Hawas Boa')!.id);

  const again = fresh(storage); // "reload the page"
  const ice2 = again.get(ice.id);
  assert.ok(ice2);
  assert.equal(ice2.purchased, true);
  assert.equal(ice2.purchase_date, '2026-11-01');
  assert.equal(ice2.price, 39.99);
  assert.equal(ice2.notes, 'Summer staple');
  assert.equal(ice2.amazon_url, 'https://www.amazon.com/dp/B01ABCDEF');
  assert.equal(again.list().length, 37, 'deleted seed entry is not resurrected');
});

test('create, update and delete', () => {
  const c = fresh();
  const f = c.create({ name: 'Hawas Test Release', comparison_fragrance: 'Something Nice', price: 50 });
  assert.equal(f.price_source, 'manual');
  assert.ok(f.price_updated_at);
  assert.deepEqual([...f.manual_fields].sort(), ['comparison_fragrance', 'name']);
  assert.throws(() => c.create({ name: 'hawas test release' }), DuplicateNameError);

  const u = c.update(f.id, { notes: 'Nice', purchased: true, purchase_date: '2026-10-10', purchase_price: 45 });
  assert.ok(u);
  assert.equal(u.purchased, true);
  assert.equal(u.purchase_price, 45);
  assert.equal(u.price, 50, 'current price kept separate from purchase price');

  const cleared = c.update(f.id, { price: null });
  assert.equal(cleared?.price, null);
  assert.equal(cleared?.price_source, null);

  assert.throws(() => c.update(f.id, { name: 'Hawas Ice' }), DuplicateNameError);
  assert.equal(c.delete(f.id), true);
  assert.equal(c.get(f.id), null);
  assert.equal(c.delete(f.id), false);
  assert.equal(c.update(9999, { notes: 'x' }), null);
});

test('a refused write changes nothing and reports it', () => {
  const storage = new MemoryStorage();
  const c = fresh(storage);
  const ice = key(c, 'Hawas Ice')!;
  storage.failWrites = true;
  assert.throws(() => c.update(ice.id, { notes: 'lost?' }), StorageError);
  assert.equal(c.get(ice.id)?.notes, null, 'in-memory state matches what is saved');
  assert.equal(c.writeFailed, true);
  storage.failWrites = false;
  c.update(ice.id, { notes: 'kept' });
  assert.equal(fresh(storage).get(ice.id)?.notes, 'kept');
  assert.equal(c.writeFailed, false);
});

test('two tabs never overwrite each other', () => {
  const storage = new MemoryStorage();
  const tabA = fresh(storage);
  const tabB = fresh(storage);
  const ice = key(tabA, 'Hawas Ice')!;
  const fire = key(tabA, 'Hawas Fire')!;
  tabA.update(ice.id, { notes: 'from A' });
  tabB.update(fire.id, { notes: 'from B' }); // B's in-memory copy is stale; it must re-read first
  const reloaded = fresh(storage);
  assert.equal(reloaded.get(ice.id)?.notes, 'from A');
  assert.equal(reloaded.get(fire.id)?.notes, 'from B');
  assert.equal(tabA.syncFromStorage(), true, 'tab A picks up B’s change');
  assert.equal(tabA.get(fire.id)?.notes, 'from B');
});

test('unreadable saved data is kept aside, never thrown away', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, '{"format":"hawas-tracker-local", broken');
  const c = fresh(storage);
  assert.equal(c.loadIssue?.kind, 'corrupt');
  assert.equal(c.list().length, 38, 'starts fresh');
  const kept = c.loadIssue?.kind === 'corrupt' ? storage.getItem(c.loadIssue.preservedAs) : null;
  assert.equal(kept, '{"format":"hawas-tracker-local", broken');
});

test('data from a newer app version is never overwritten', () => {
  const storage = new MemoryStorage();
  const c = fresh(storage);
  const raw = JSON.parse(storage.getItem(STORAGE_KEY)!) as Record<string, unknown>;
  raw.version = 99;
  storage.setItem(STORAGE_KEY, JSON.stringify(raw));
  const old = fresh(storage);
  assert.equal(old.readOnly, true);
  assert.throws(() => old.update(old.list()[0].id, { notes: 'x' }), StorageError);
  assert.equal((JSON.parse(storage.getItem(STORAGE_KEY)!) as { version: number }).version, 99);
  void c;
});

test('works in memory when the browser blocks storage', () => {
  const storage = new MemoryStorage();
  storage.failWrites = true;
  const c = fresh(storage);
  assert.equal(c.list().length, 38);
  assert.equal(c.writeFailed, true);
});

test('undo restores a deleted fragrance with its personal data', () => {
  const c = fresh();
  const ice = key(c, 'Hawas Ice')!;
  c.update(ice.id, { purchased: true, notes: 'keep me' });
  const snap = c.snapshot();
  c.delete(ice.id);
  assert.equal(key(c, 'Hawas Ice'), null);
  c.restore(snap);
  assert.equal(key(c, 'Hawas Ice')?.notes, 'keep me');
  assert.equal(c.isTombstoned('Rasasi', 'hawas ice'), false);
});

test('backup reminder tracks personal changes only', () => {
  const c = fresh();
  assert.equal(c.unbackedSince, null, 'seeding is not a personal change');
  c.update(c.list()[0].id, { notes: 'x' });
  assert.ok(c.unbackedSince);
  c.markExported();
  assert.equal(c.unbackedSince, null);
  assert.ok(c.lastExportAt);
});

test('catalog keys match retailer title variants', () => {
  assert.equal(catalogKey('Hawas for Him (Original)'), 'hawas for him');
  assert.equal(catalogKey('HAWAS FOR HIM'), 'hawas for him');
  assert.equal(catalogKey('HAWAS WOMEN'), 'hawas for her');
  assert.equal(catalogKey('Rasasi Hawas Him 50ml Eau De Parfum'), 'hawas for him');
  assert.equal(catalogKey('Hawas Her 50ml'), 'hawas for her');
  assert.equal(catalogKey('Hawas For Him - Boa (Limited Edition)'), 'hawas boa');
  assert.equal(catalogKey('Rasasi Hawas Eclat For Women'), 'hawas for her eclat');
  assert.equal(catalogKey('Hawas For Her Éclat'), 'hawas for her eclat');
  assert.equal(catalogKey('HAWAS ICE EDP'), 'hawas ice');
  assert.equal(catalogKey('Hawas Atlantis for Him'), 'hawas atlantis');
  assert.equal(catalogKey('Hawas Viper 100ml'), 'hawas viper');
});

test('version 1 data gains the wishlist, photos and Rouge without losing anything', () => {
  const storage = new MemoryStorage();
  const c = fresh(storage);
  c.update(key(c, 'Hawas Ice')!.id, { purchased: true, purchase_price: 30, notes: 'mine' });

  // Rewind to what version 1 saved.
  const v1 = JSON.parse(storage.getItem(STORAGE_KEY)!) as { version: number; seed_version: number; fragrances: Record<string, unknown>[] };
  v1.version = 1;
  v1.seed_version = 1;
  v1.fragrances = v1.fragrances.filter((f) => f.name !== 'Hawas Rouge').map(({ wishlist: _w, photo_id: _p, ...rest }) => rest);
  const raw = JSON.stringify(v1);
  storage.setItem(STORAGE_KEY, raw);

  const upgraded = fresh(storage);
  const ice = key(upgraded, 'Hawas Ice');
  assert.equal(ice?.purchase_price, 30);
  assert.equal(ice?.notes, 'mine');
  assert.ok(upgraded.list().every((f) => f.wishlist === false && f.photo_id === null));
  assert.ok(key(upgraded, 'Hawas Rouge'));
  assert.equal(storage.getItem(`${STORAGE_KEY}.pre-v1`), raw, 'the original is kept');
  assert.equal((JSON.parse(storage.getItem(STORAGE_KEY)!) as { version: number }).version, DATA_VERSION);
});
