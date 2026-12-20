import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { StoreError, readJsonStore, updateJsonStore } from '../lib/githubJson.js';

// GitHub у пам'яті; process.cwd() — тимчасова папка, щоб тести не торкалися справжніх даних
const home = process.cwd();
const dir = mkdtempSync(join(tmpdir(), 'shop-store-'));
mkdirSync(join(dir, 'public/data'), { recursive: true });
process.chdir(dir);
console.warn = console.error = () => {};
after(() => process.chdir(home));

const store = { repoPath: 'public/data/list.json', label: 'test', commitMessage: 'test' };
const local = join(dir, store.repoPath);
let remote;
let commits;
let onRead; // (номер читання) → статус помилки або undefined
let onPut; // (номер запису) → 'lost' | 'lost-after-save' | undefined

beforeEach(() => {
  process.env.GITHUB_TOKEN = 'fake';
  process.env.VERCEL = '1';
  writeFileSync(local, JSON.stringify([{ id: 'old' }]));
  remote = { sha: 'v1', data: [{ id: 'a', price: 1 }, { id: 'b', price: 1 }] };
  commits = 0;
  onRead = onPut = () => undefined;
  let reads = 0;
  let puts = 0;
  const json = (status, body) => new Response(JSON.stringify(body), { status });
  globalThis.fetch = async (url, init = {}) => {
    if (init.method !== 'PUT') {
      const failure = onRead(++reads);
      if (failure) return json(failure, {});
      const snapshot = { sha: remote.sha, content: Buffer.from(JSON.stringify(remote.data)).toString('base64') };
      await new Promise((r) => setTimeout(r, 5)); // двоє встигають прочитати те саме
      return json(200, snapshot);
    }
    const fate = onPut(++puts);
    if (fate === 'lost') throw new TypeError('fetch failed');
    const { sha, content } = JSON.parse(init.body);
    if (sha !== remote.sha) return json(409, { message: 'sha mismatch' });
    const text = Buffer.from(content, 'base64').toString();
    const { createHash } = await import('node:crypto');
    const body = Buffer.from(text);
    remote = { sha: createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex'), data: JSON.parse(text) };
    commits += 1;
    if (fate === 'lost-after-save') throw new TypeError('socket hang up');
    return json(200, {});
  };
});

const setPrice = (id, price) => (list) => list.map((p) => (p.id === id ? { ...p, price } : p));

test('двоє змінюють різні товари одночасно: обидві зміни на місці', async () => {
  await Promise.all([updateJsonStore(store, setPrice('a', 100)), updateJsonStore(store, setPrice('b', 200))]);
  assert.deepEqual(remote.data.map((p) => p.price), [100, 200]);
  assert.equal(commits, 2);
});

test('двоє додають той самий товар: другому кажемо, що він уже є', async () => {
  const add = (list) => {
    if (list.some((p) => p.id === 'new')) throw new StoreError(409, 'Товар уже існує');
    return [{ id: 'new' }, ...list];
  };
  const results = await Promise.allSettled([updateJsonStore(store, add), updateJsonStore(store, add)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(commits, 1);
});

test('GitHub на мить не відповів: стара копія з деплою не перезаписує свіжий каталог', async () => {
  onRead = (n) => (n === 1 ? 503 : undefined);
  await updateJsonStore(store, setPrice('a', 50));
  assert.deepEqual(remote.data.map((p) => p.id), ['a', 'b']);
});

test('GitHub не відповідає зовсім: помилка, а не «збережено»', async () => {
  onRead = () => 503;
  await assert.rejects(updateJsonStore(store, setPrice('a', 50)), (e) => e instanceof StoreError && e.status === 502);
  assert.equal(commits, 0);
});

test('відповідь загубилася, але запис пройшов: зміну не застосовано двічі', async () => {
  onPut = (n) => (n === 1 ? 'lost-after-save' : undefined);
  const { data } = await updateJsonStore(store, (list) => [{ id: 'new' }, ...list]);
  assert.equal(commits, 1);
  assert.deepEqual(data.map((p) => p.id), ['new', 'a', 'b']);
});

test('запит загубився до запису: повторюємо', async () => {
  onPut = (n) => (n === 1 ? 'lost' : undefined);
  await updateJsonStore(store, setPrice('a', 7));
  assert.equal(remote.data[0].price, 7);
});

test('відмова у зміні нічого не записує', async () => {
  const refuse = () => {
    throw new StoreError(404, 'Товар не знайдено');
  };
  await assert.rejects(updateJsonStore(store, refuse), { status: 404 });
  assert.equal(commits, 0);
});

test('список цілком зберігається лише поверх версії, яку відкрили', async () => {
  const { version } = await readJsonStore(store);
  const first = await updateJsonStore(store, () => [{ id: 'mine' }], { expectedVersion: version });
  await assert.rejects(updateJsonStore(store, () => [{ id: 'colleague' }], { expectedVersion: version }), { status: 409 });
  await updateJsonStore(store, () => [{ id: 'mine again' }], { expectedVersion: first.version });
  assert.deepEqual(remote.data, [{ id: 'mine again' }]);
});

test('копію з деплою показуємо, але зберегти її не даємо', async () => {
  onRead = (n) => (n === 1 ? 503 : undefined);
  const { data, version } = await readJsonStore(store);
  assert.deepEqual(data, [{ id: 'old' }]);
  assert.equal(version, null);
  await assert.rejects(updateJsonStore(store, () => data, { expectedVersion: version }), { status: 409 });
  assert.equal(commits, 0);
});

test('без GITHUB_TOKEN: на Vercel помилка, локально — запис у файл', async () => {
  delete process.env.GITHUB_TOKEN;
  await assert.rejects(updateJsonStore(store, () => [{ id: 'x' }]), { status: 502 });
  delete process.env.VERCEL;
  const { version } = await readJsonStore(store);
  await updateJsonStore(store, () => [{ id: 'x' }], { expectedVersion: version });
  assert.deepEqual(JSON.parse(readFileSync(local, 'utf8')), [{ id: 'x' }]);
});
