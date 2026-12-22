// Клієнт справжнього сервера: жодної подвійної відповіді й жодного стрибка назад у часі.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createServer } from '../src/api/client.js';

const ME = { id: 1, name: 'Вікторія Зразкова', role: 'admin', canEditTexts: false };
const dialog = (patch) => ({
  id: 7, status: 'new', assigneeId: null, awaitingReply: true, patient: { name: 'Марія Вигадана' },
  items: [{ id: 'm1', dir: 'in', at: 1000, text: 'Вітаю' }], ...patch,
});
const snapshot = (...dialogs) => ({ meId: 1, role: 'admin', staff: [ME], sources: [], dialogs });

let calls;
let answer; // (path, init) => [status, body, etag] або Error
beforeEach(() => {
  calls = [];
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
  globalThis.fetch = async (url, init = {}) => {
    const path = url.replace('/api/panel', '');
    calls.push({ path, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body, headers: init.headers });
    const res = await answer(path, init);
    if (res instanceof Error) throw res;
    const [status, body, etag] = res;
    return new Response(status === 304 ? null : JSON.stringify(body), { status, headers: etag ? { ETag: etag } : {} });
  };
});

const replies = () => calls.filter((c) => c.path.endsWith('/reply'));

test('повтор після обриву йде з тим самим ключем, новий текст — з новим', async () => {
  const api = createServer(ME);
  answer = (path) => (path === '/state' ? [200, snapshot(dialog())] : new TypeError('network'));
  await api.reconnect();
  await assert.rejects(api.reply(7, 'Добрий день'), /немає зв'язку/);
  assert.equal(api.getState().online, false);
  await assert.rejects(api.reply(7, 'Добрий день'));
  await assert.rejects(api.reply(7, 'Інший текст'));
  const [a, b, c] = replies().map((r) => r.body.request_id);
  assert.equal(a, b);
  assert.notEqual(b, c);
});

test('однакова відповідь після успішної — це нова відповідь', async () => {
  const api = createServer(ME);
  answer = (path) => [200, path === '/state' ? snapshot(dialog()) : { ok: true }];
  await api.reply(7, 'Добре');
  await api.reply(7, 'Добре');
  const [a, b] = replies().map((r) => r.body.request_id);
  assert.notEqual(a, b);
});

test('сервер відмовив — причина зрозуміла, а стан одразу свіжий', async () => {
  const api = createServer(ME);
  answer = () => [200, snapshot(dialog())];
  await api.reconnect();
  answer = (path) => (path === '/state' ? [200, snapshot(dialog({ assigneeId: 2, status: 'in_work' }))] : [409, { detail: 'changed' }]);
  await assert.rejects(api.take(7), /щойно змінив колега/);
  assert.equal(calls.find((c) => c.path.endsWith('/take')).body.seen, null);
  await new Promise((r) => { setTimeout(r, 5); });
  assert.equal(api.getState().dialogs[0].assigneeId, 2);
  assert.equal(api.getState().online, true);
});

test('запізніла стара відповідь не повертає екран назад', async () => {
  const api = createServer(ME);
  let release;
  answer = () => new Promise((r) => { release = () => r([200, snapshot(dialog())]); });
  const slow = api.reconnect();
  await new Promise((r) => { setTimeout(r, 5); });
  const old = release;
  answer = () => [200, snapshot(dialog({ assigneeId: 1, status: 'in_work' }))];
  await api.reconnect();
  old();
  await slow;
  assert.equal(api.getState().dialogs[0].assigneeId, 1);
});

test('прочитане не стає непрочитаним, доки пацієнт не напише знову', async () => {
  const api = createServer(ME);
  answer = () => [200, snapshot(dialog())];
  await api.reconnect();
  assert.equal(api.getState().dialogs[0].unread, true);
  api.markRead(7);
  await api.reconnect();
  assert.equal(api.getState().dialogs[0].unread, false);
  const items = [...dialog().items, { id: 'm2', dir: 'in', at: 2000, text: 'Ще' }];
  answer = () => [200, snapshot(dialog({ items }))];
  await api.reconnect();
  assert.equal(api.getState().dialogs[0].unread, true);
});

test('304 лишає стан, 401 повертає на вхід, смуга — з другої невдачі', async () => {
  let lost = 0;
  const api = createServer(ME, { onAuthLost: () => { lost += 1; } });
  answer = () => [200, snapshot(dialog()), '"v1"'];
  await api.reconnect();
  const before = api.getState();
  answer = (_, init) => { assert.equal(init.headers['If-None-Match'], '"v1"'); return [304]; };
  await api.reconnect();
  assert.equal(api.getState(), before);
  answer = () => new TypeError('network');
  await api.reconnect();
  assert.equal(api.getState().online, true);
  await api.reconnect();
  assert.equal(api.getState().online, false);
  answer = () => [304];
  await api.reconnect();
  assert.equal(api.getState().online, true);
  answer = () => [401, { detail: 'session' }];
  await api.reconnect();
  assert.equal(lost, 1);
});

test('файл спершу завантажується, а повтор іде з тим самим ключем', async () => {
  const api = createServer(ME);
  const file = new File(['вміст'], 'план.pdf', { type: 'application/pdf' });
  let fail = true;
  answer = (path) => {
    if (path === '/uploads') return [200, { id: 'u1' }];
    return path.endsWith('/reply') && fail ? new TypeError('network') : [200, path === '/state' ? snapshot(dialog()) : { ok: true }];
  };
  await assert.rejects(api.reply(7, 'Ось план', 1, { file }));
  fail = false;
  await api.reply(7, 'Ось план', 1, { file });
  const [a, b] = replies().map((r) => r.body);
  assert.equal(a.request_id, b.request_id);
  assert.deepEqual(b.file, { id: 'u1', name: 'план.pdf', type: 'application/pdf' });
  assert.equal(calls.filter((c) => c.path === '/uploads').length, 2);
  assert.equal(calls.find((c) => c.path === '/uploads').body, file);
});

test('файл не завантажився — відповідь не йде', async () => {
  const api = createServer(ME);
  answer = (path) => (path === '/uploads' ? [413, { detail: 'big' }] : [200, snapshot(dialog())]);
  await assert.rejects(api.reply(7, '', 1, { file: new File(['x'], 'x.bin') }), /завеликий/);
  assert.equal(replies().length, 0);
});

test('зменшене фото береться з пам\'яті, причина відмови зрозуміла', async () => {
  const api = createServer(ME);
  answer = () => [200, {}];
  await api.media('m5', 'thumb');
  await api.media('m5', 'thumb');
  assert.deepEqual(calls.map((c) => c.path), ['/media/5/thumb']);
  answer = () => [404, { detail: 'file' }];
  await assert.rejects(api.media('m5', 'file'), /уже не віддає/);
});
