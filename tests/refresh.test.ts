import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ShopifyCatalogProvider, htmlToText, isStandaloneHawasFragrance } from '../src/lib/catalog';
import { MemoryStorage } from '../src/lib/collection';
import { AUTO_RETRY_BACKOFF_MS, runRefresh, shouldAutoRefresh } from '../src/lib/refresh';
import { failingProvider, fakeProvider, fresh } from './helpers';

const ICE = { brand: 'Rasasi', name: 'HAWAS ICE', source_url: 'https://rasasistore.com/products/hawas-ice', scent_profile: 'Icy citrus and apple over amber.' };
/** A made-up release that isn't in the built-in list. */
const NEW = { brand: 'Rasasi', name: 'Hawas Testflight', source_url: 'https://rasasistore.com/products/hawas-testflight', scent_profile: 'Red fruits and saffron.' };

test('refresh adds new releases and updates catalog info without touching personal data', async () => {
  const db = fresh();
  const ice = db.findByKey('Rasasi', 'hawas ice');
  assert.ok(ice);
  db.update(ice.id, {
    purchased: true, purchase_date: '2026-11-02', purchase_price: 41, price: 44.5, notes: 'Mine!', amazon_url: 'https://www.amazon.com/dp/B0ICE',
  });

  const out = await runRefresh(db, { trigger: 'test', providers: [fakeProvider([ICE, NEW])] });
  assert.equal(out.kind, 'completed');
  if (out.kind !== 'completed') return;
  assert.equal(out.status, 'success');
  assert.deepEqual(out.details.added, ['Hawas Testflight']);
  assert.ok(out.details.updated.some((u) => u.name === 'Hawas Ice' && u.fields.includes('scent_profile')));

  const after = db.findByKey('Rasasi', 'hawas ice');
  assert.ok(after);
  assert.equal(after.scent_profile, ICE.scent_profile);
  assert.equal(after.verification_status, 'verified');
  assert.ok(after.last_checked_at);
  // personal fields untouched
  assert.equal(after.purchased, true);
  assert.equal(after.purchase_date, '2026-11-02');
  assert.equal(after.purchase_price, 41);
  assert.equal(after.price, 44.5);
  assert.equal(after.price_source, 'manual');
  assert.equal(after.notes, 'Mine!');
  assert.equal(after.amazon_url, 'https://www.amazon.com/dp/B0ICE');

  const added = db.findByKey('Rasasi', 'hawas testflight');
  assert.ok(added);
  assert.equal(added.comparison_confidence, 'none');
  assert.equal(added.purchased, false);
  assert.equal(db.list().length, 39);

  // second identical run: no duplicates, nothing reported as changed
  const again = await runRefresh(db, { trigger: 'test', providers: [fakeProvider([ICE, NEW])] });
  assert.equal(again.kind === 'completed' && again.details.added.length, 0);
  assert.equal(again.kind === 'completed' && again.details.updated.length, 0);
  assert.equal(db.list().length, 39);
});

test('hand-edited catalog fields are locked against refreshes', async () => {
  const db = fresh();
  const ice = db.findByKey('Rasasi', 'hawas ice');
  assert.ok(ice);
  db.update(ice.id, { scent_profile: 'My own description' });
  await runRefresh(db, { trigger: 'test', providers: [fakeProvider([ICE])] });
  assert.equal(db.findByKey('Rasasi', 'hawas ice')?.scent_profile, 'My own description');
});

test('fragrances missing from a source are kept, deleted ones are not re-added', async () => {
  const db = fresh();
  const added = db.create({ name: 'Hawas Testflight' });
  db.delete(added.id);
  const out = await runRefresh(db, { trigger: 'test', providers: [fakeProvider([NEW])] });
  assert.equal(out.kind === 'completed' && out.details.added.length, 0);
  assert.equal(db.findByKey('Rasasi', 'hawas testflight'), null);
  assert.equal(db.list().length, 38, 'seeded entries absent from the source are not deleted');
});

test('reference providers cannot add fragrances', async () => {
  const db = fresh();
  await runRefresh(db, { trigger: 'test', providers: [fakeProvider([NEW], { trust: 'reference' })] });
  assert.equal(db.findByKey('Rasasi', 'hawas testflight'), null);
});

test('failed sources are recorded and existing data retained', async () => {
  const db = fresh();
  const before = db.list();
  const failed = await runRefresh(db, { trigger: 'test', providers: [failingProvider()] });
  assert.equal(failed.kind === 'completed' && failed.status, 'failed');
  assert.match(failed.kind === 'completed' ? failed.error ?? '' : '', /network down/);
  assert.deepEqual(db.list(), before);
  assert.equal(db.lastSuccessfulSync(), null, 'a failed run is not a successful refresh');

  const partial = await runRefresh(db, { trigger: 'test', providers: [failingProvider(), fakeProvider([NEW])] });
  assert.equal(partial.kind === 'completed' && partial.status, 'partial');
  assert.ok(db.findByKey('Rasasi', 'hawas testflight'));
  assert.ok(db.lastSuccessfulSync());
});

test('only one refresh runs at a time', async () => {
  const db = fresh();
  let release: () => void = () => {};
  const slow = fakeProvider(() => new Promise((r) => { release = () => r([]); }));
  const first = runRefresh(db, { trigger: 'test', providers: [slow] });
  const second = await runRefresh(db, { trigger: 'test', providers: [fakeProvider([])] });
  assert.equal(second.kind, 'already_running');
  assert.equal(db.beginSync('test'), null, 'lock is held');
  release();
  assert.equal((await first).kind, 'completed');
  assert.notEqual(db.beginSync('test'), null, 'lock released afterwards');
});

test('stale locks from crashed runs expire', () => {
  const db = fresh();
  assert.ok(db.beginSync('test', new Date(Date.now() - 60 * 60 * 1000)));
  assert.ok(db.beginSync('test'), 'an hour-old running row no longer blocks');
});

test('Shopify provider keeps standalone Hawas fragrances only', async () => {
  const products = [
    { title: 'Hawas Venom', handle: 'hawas-venom', body_html: '<h2><strong>Product Overview</strong></h2><p>Bold &amp; dark.</p>', product_type: 'Eau de Parfum' },
    { title: 'Hawas Pink - Gift Set', handle: 'hawas-pink-gift-set', body_html: '', product_type: 'Gift Set' },
    { title: 'Hawas Fire & Ice Duo', handle: 'duo', body_html: '', product_type: 'Bundle' },
    { title: 'Hawas Discovery Set', handle: 'disc', body_html: '', product_type: 'Discovery Set' },
    { title: 'Hawas For Him - Boa (Limited Edition)', handle: 'boa', body_html: null, product_type: 'Eau de Parfum' },
    { title: 'HAWAS TESTFLIGHT', handle: 'hawas-testflight', body_html: '<p>Rose</p>', product_type: '' },
    { title: 'Daarej', handle: 'daarej', body_html: '', product_type: 'Fragrance' },
  ];
  const calls: string[] = [];
  const fetchImpl = async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ products: url.includes('page=1') ? products : [] }), { headers: { 'content-type': 'application/json' } });
  };
  const p = new ShopifyCatalogProvider('t', 'Test', 'https://shop.example', fetchImpl);
  const items = await p.fetchItems();
  assert.deepEqual(items.map((i) => i.name), ['Hawas Venom', 'Hawas For Him Boa (Limited Edition)', 'Hawas Testflight']);
  assert.equal(items[0].scent_profile, 'Bold & dark.');
  assert.equal(items[2].source_url, 'https://shop.example/products/hawas-testflight');
  assert.equal(calls.length, 1, 'stops paging when a page is short');

  const db = fresh();
  const out = await runRefresh(db, { trigger: 'test', providers: [p] });
  assert.equal(out.kind === 'completed' && out.details.added.join(), 'Hawas Testflight', 'Boa matched the seeded entry');
});

test('Shopify provider reports HTTP and format errors', async () => {
  const notFound = new ShopifyCatalogProvider('t', 'Test', 'https://x', async () => new Response('nope', { status: 503 }));
  await assert.rejects(() => notFound.fetchItems(), /HTTP 503/);
  const html = new ShopifyCatalogProvider('t', 'Test', 'https://x', async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }));
  await assert.rejects(() => html.fetchItems(), /expected JSON/);
});

test('helpers: html to text and product filtering', () => {
  assert.equal(htmlToText('<p>A&nbsp;b</p><script>alert(1)</script><p>C &#39;d&#39;</p>'), "A b\nC 'd'");
  assert.equal(isStandaloneHawasFragrance('Hawas Ice Travel Gift Set'), false);
  assert.equal(isStandaloneHawasFragrance('Hawas Ice'), true);
  assert.equal(isStandaloneHawasFragrance('Daarej'), false);
});

test('the refresh lock is shared between tabs', async () => {
  const storage = new MemoryStorage();
  const tabA = fresh(storage);
  const tabB = fresh(storage);
  let release: () => void = () => {};
  const slow = fakeProvider(() => new Promise((r) => { release = () => r([]); }));
  const first = runRefresh(tabA, { trigger: 'test', providers: [slow] });
  assert.equal((await runRefresh(tabB, { trigger: 'test', providers: [fakeProvider([])] })).kind, 'already_running');
  release();
  await first;
  assert.equal((await runRefresh(tabB, { trigger: 'test', providers: [fakeProvider([])] })).kind, 'completed');
});

test('auto refresh only runs when the catalog is a day old, and backs off after failures', async () => {
  const db = fresh();
  assert.deepEqual(shouldAutoRefresh(db), { run: true });
  await runRefresh(db, { trigger: 'test', providers: [failingProvider()] });
  assert.deepEqual(shouldAutoRefresh(db), { run: false, reason: 'backoff' });
  assert.deepEqual(shouldAutoRefresh(db, Date.now() + AUTO_RETRY_BACKOFF_MS + 1000), { run: true });
  await runRefresh(db, { trigger: 'test', providers: [fakeProvider([])] });
  assert.deepEqual(shouldAutoRefresh(db), { run: false, reason: 'fresh' });
  assert.deepEqual(shouldAutoRefresh(db, Date.now() + 25 * 3600_000), { run: true });
});
