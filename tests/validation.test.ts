import assert from 'node:assert/strict';
import { test } from 'node:test';
import { amazonLink, amazonSearchUrl, isValidAmazonUrl } from '../src/lib/amazon';
import { parseBackup, parseBackupPhotos, parseCsv, parseCsvRows, toCsv } from '../src/lib/backup';
import { computeStats } from '../src/lib/stats';
import { isPhotoData } from '../src/lib/photos';
import type { Fragrance } from '../src/lib/types';
import { parseFragranceInput } from '../src/lib/validate';
import { fresh } from './helpers';

test('Amazon URL validation', () => {
  for (const ok of ['https://www.amazon.com/dp/B0ABC', 'https://amazon.co.uk/x', 'https://amzn.to/3abc', 'https://a.co/d/xyz']) {
    assert.equal(isValidAmazonUrl(ok), true, ok);
  }
  for (const bad of ['http://www.amazon.com/dp/B0', 'https://amazon.com.evil.io/x', 'https://evil-amazon.com/', 'javascript:alert(1)', 'https://user:pw@amazon.com/', 'not a url']) {
    assert.equal(isValidAmazonUrl(bad), false, bad);
  }
  assert.equal(amazonSearchUrl('Hawas for Him (Original)'), 'https://www.amazon.com/s?k=Rasasi%20Hawas%20for%20Him');
  assert.equal(amazonLink({ name: 'Hawas Ice', brand: 'Rasasi', amazon_url: null }).kind, 'search');
  assert.equal(amazonLink({ name: 'Hawas Ice', brand: 'Rasasi', amazon_url: 'https://www.amazon.com/dp/B0' }).kind, 'listing');
});

test('input validation', () => {
  assert.deepEqual(parseFragranceInput({ price: '$1,234.567' }), { ok: true, value: { price: 1234.57 } });
  assert.equal(parseFragranceInput({ price: -1 }).ok, false);
  assert.equal(parseFragranceInput({ price: 'abc' }).ok, false);
  assert.equal(parseFragranceInput({ purchase_date: '2026-02-30' }).ok, false);
  assert.equal(parseFragranceInput({ purchase_date: '2026-02-28' }).ok, true);
  assert.equal(parseFragranceInput({ purchased: 'yes' }).ok, false);
  assert.equal(parseFragranceInput({ amazon_url: 'https://ebay.com/x' }).ok, false);
  assert.equal(parseFragranceInput({ hacked: 1 }).ok, false);
  assert.equal(parseFragranceInput({ name: '   ' }).ok, false);
  assert.equal(parseFragranceInput({ notes: 'x'.repeat(5001) }).ok, false);
  assert.deepEqual(parseFragranceInput({ notes: '  ' }), { ok: true, value: { notes: null } });
  assert.equal(parseFragranceInput({ source_url: 'javascript:alert(1)' }).ok, false);
  assert.equal(parseFragranceInput([]).ok, false);
});

test('stats never treat a missing price as $0', () => {
  const c = fresh();
  const [a, b, d, e] = c.list();
  c.update(a.id, { purchased: true, purchase_price: 50 });
  c.update(b.id, { purchased: true, price: 30 });
  c.update(d.id, { price: 20, wishlist: true });
  c.update(e.id, { wishlist: true });
  c.update(a.id, { wishlist: true }); // owned, so it doesn't count as wanted
  const s = computeStats(c.list());
  assert.equal(s.tracked, 38);
  assert.equal(s.purchased, 2);
  assert.equal(s.remaining, 36);
  assert.deepEqual(s.spent, { total: 80, missing: 0, estimated: 1 });
  assert.equal(s.wished, 2);
  assert.deepEqual(s.wishlistCost, { total: 20, missing: 1, estimated: 0 });
});

test('JSON export and import round-trip without data loss', () => {
  const src = fresh();
  const ice = src.findByKey('Rasasi', 'hawas ice');
  assert.ok(ice);
  src.update(ice.id, { purchased: true, purchase_date: '2026-11-03', purchase_price: 42, price: 45, notes: 'Line 1\nLine "2" <b>', amazon_url: 'https://amzn.to/abc', scent_profile: 'Mine' });
  src.create({ name: 'Hawas Custom', notes: 'custom' });
  const backup = JSON.parse(JSON.stringify(src.exportBackup())) as unknown;

  const dst = fresh();
  dst.update(dst.findByKey('Rasasi', 'hawas fire')!.id, { notes: 'will be replaced' });
  const parsed = parseBackup(backup);
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  const result = dst.importEntries(parsed.value, 'replace');
  assert.equal(result.inserted, 1, 'the custom entry is new here');
  assert.equal(result.removed, 0);
  assert.equal(dst.list().length, 39);
  assert.deepEqual(src.importEntries(parsed.value, 'merge'), { inserted: 0, updated: 0, removed: 0 }, 'unchanged entries are not counted');

  const strip = (list: Fragrance[]) => list.map(({ id: _id, ...rest }) => rest);
  assert.deepEqual(strip(dst.list()), strip(src.list()));

  // merge mode keeps local-only entries
  const local = fresh();
  local.create({ name: 'Hawas Local Only' });
  local.importEntries(parsed.value, 'merge');
  assert.ok(local.findByKey('Rasasi', 'hawas local only'));
  assert.equal(local.findByKey('Rasasi', 'hawas ice')?.notes, 'Line 1\nLine "2" <b>');
});

test('backups from the earlier SQLite version still import', () => {
  const old = {
    format: 'hawas-tracker-backup',
    version: 1,
    schema_version: 1,
    exported_at: '2026-11-15T21:00:00.000Z',
    fragrances: [{ id: 7, brand: 'Rasasi', name: 'Hawas Ice', catalog_key: 'hawas ice', purchased: 1, purchase_date: '2026-11-01', price: 40, price_source: 'manual', manual_fields: '["name"]', notes: 'old' }],
  };
  const r = parseBackup(old);
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  const c = fresh();
  c.importEntries(r.value, 'merge');
  const ice = c.findByKey('Rasasi', 'hawas ice')!;
  assert.equal(ice.purchased, true);
  assert.equal(ice.notes, 'old');
});

test('CSV export and import round-trip, and spreadsheet edits merge by column', () => {
  const src = fresh();
  const ice = src.findByKey('Rasasi', 'hawas ice')!;
  const tricky = '=SUM(A1) "quoted", comma\nnewline';
  src.update(ice.id, { purchased: true, purchase_date: '2026-11-03', purchase_price: 42, price: 45, notes: tricky, amazon_url: 'https://amzn.to/abc' });
  const csv = toCsv(src.list());
  assert.ok(csv.startsWith('﻿Name,Owned,'));
  assert.ok(csv.includes(`"'=SUM(A1) ""quoted"", comma\nnewline"`), 'formula-like cells are neutralised');

  const parsed = parseCsv(csv);
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.error);
  if (!parsed.ok) return;
  const dst = fresh();
  dst.importEntries(parsed.value.entries, 'merge', parsed.value.columns);
  const got = dst.findByKey('Rasasi', 'hawas ice')!;
  assert.equal(got.notes, tricky);
  assert.equal(got.purchased, true);
  assert.equal(got.purchase_date, '2026-11-03');
  assert.equal(got.purchase_price, 42);
  assert.equal(got.price, 45);
  assert.equal(got.amazon_url, 'https://amzn.to/abc');
  assert.equal(dst.list().length, 38);
  const strip = (list: Fragrance[]) => list.map((f) => [f.name, f.comparison_fragrance, f.comparison_confidence, f.verification_status, f.source_url, f.scent_profile]);
  assert.deepEqual(strip(dst.list()), strip(src.list()), 'catalog fields survive the round trip');

  // A hand-made sheet with only some columns updates just those
  const sheet = 'Fragrance name,Price\r\nHawas Fire,$59.50\r\nHawas Brand New,\r\n';
  const p2 = parseCsv(sheet);
  assert.ok(p2.ok, p2.ok ? '' : p2.error);
  if (!p2.ok) return;
  dst.update(dst.findByKey('Rasasi', 'hawas fire')!.id, { notes: 'keep' });
  const r = dst.importEntries(p2.value.entries, 'merge', p2.value.columns);
  assert.deepEqual(r, { inserted: 1, updated: 1, removed: 0 });
  const fire = dst.findByKey('Rasasi', 'hawas fire')!;
  assert.equal(fire.price, 59.5);
  assert.equal(fire.price_source, 'manual');
  assert.equal(fire.notes, 'keep', 'columns not in the sheet are untouched');
  assert.ok(dst.findByKey('Rasasi', 'hawas brand new'));
});

test('CSV parser handles quotes and rejects bad sheets', () => {
  assert.deepEqual(parseCsvRows('a,"b ""c""",d\n1,"x,\ny",3'), [['a', 'b "c"', 'd'], ['1', 'x,\ny', '3']]);
  assert.equal(parseCsv('Name,Mystery\nHawas Ice,1').ok, false);
  assert.equal(parseCsv('Price\n10').ok, false);
  assert.equal(parseCsv('Name,Price\nHawas Ice,abc').ok, false);
  assert.equal(parseCsv('Name,Amazon URL\nHawas Ice,https://evil.com').ok, false);
  assert.equal(parseCsv('Name\nHawas A\nHAWAS A').ok, false);
});

test('backup parser rejects bad files', () => {
  assert.equal(parseBackup({ format: 'other', fragrances: [] }).ok, false);
  assert.equal(parseBackup({ format: 'hawas-tracker-backup', fragrances: [{ name: '' }] }).ok, false);
  assert.equal(parseBackup({ format: 'hawas-tracker-backup', fragrances: [{ name: 'A', amazon_url: 'https://evil.com' }] }).ok, false);
  assert.equal(parseBackup({ format: 'hawas-tracker-backup', fragrances: [{ name: 'Hawas A' }, { name: 'HAWAS A' }] }).ok, false);
});

const PHOTO_ID = '3f0c1a52-9a7e-4a51-8d0b-0c6a5f2e9b11';
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

test('photos and the wishlist survive a backup round trip', () => {
  const src = fresh();
  const verde = src.findByKey('Rasasi', 'hawas verde')!;
  src.update(verde.id, { wishlist: true, photo_id: PHOTO_ID });
  const file = JSON.parse(JSON.stringify(src.exportBackup({ [PHOTO_ID]: PHOTO }))) as unknown;
  assert.deepEqual([...parseBackupPhotos(file)], [[PHOTO_ID, PHOTO]]);

  const parsed = parseBackup(file);
  assert.ok(parsed.ok);
  const dst = fresh();
  dst.importEntries(parsed.ok ? parsed.value : [], 'merge');
  assert.equal(dst.findByKey('Rasasi', 'hawas verde')?.wishlist, true);
  assert.equal(dst.findByKey('Rasasi', 'hawas verde')?.photo_id, PHOTO_ID);

  const sheet = parseCsv(toCsv(src.list()));
  assert.ok(sheet.ok);
  const fromCsv = fresh();
  if (sheet.ok) fromCsv.importEntries(sheet.value.entries, 'merge', sheet.value.columns);
  assert.equal(fromCsv.findByKey('Rasasi', 'hawas verde')?.wishlist, true);
});

test('merging a backup from before the wishlist and photos leaves both alone', () => {
  const c = fresh();
  const ice = c.findByKey('Rasasi', 'hawas ice')!;
  c.update(ice.id, { wishlist: true, photo_id: PHOTO_ID });
  const old = parseBackup({ format: 'hawas-tracker-backup', fragrances: [{ name: 'Hawas Ice', notes: 'from the old file' }] });
  assert.ok(old.ok);
  c.importEntries(old.ok ? old.value : [], 'merge');
  const after = c.get(ice.id);
  assert.equal(after?.notes, 'from the old file');
  assert.equal(after?.wishlist, true);
  assert.equal(after?.photo_id, PHOTO_ID);
});

test('backups can only bring in real image data', () => {
  for (const bad of ['https://evil.example/x.jpg', 'javascript:alert(1)', 'data:text/html;base64,PGI+', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,abc" onerror="x', '', null, 7]) {
    assert.equal(isPhotoData(bad), false, String(bad));
  }
  const file = {
    format: 'hawas-tracker-backup',
    fragrances: [{ name: 'Hawas Ice', photo_id: PHOTO_ID }],
    photos: { [PHOTO_ID]: 'data:image/svg+xml;base64,PHN2Zz4=', '../../etc': PHOTO },
  };
  assert.equal(parseBackupPhotos(file).size, 0);
  const parsed = parseBackup(file);
  assert.ok(parsed.ok && !('photo_id' in parsed.value[0]), 'no link to a photo that was rejected');
});
