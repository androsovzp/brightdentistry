import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '../src/api/client.js';

const reply = (status, body, headers = {}) => new Response(status === 304 ? null : JSON.stringify(body), { status, headers });
function server(...answers) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push([url, init]);
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return calls;
}

test('незмінна відповідь повертає той самий об\'єкт', async () => {
  const calls = server(reply(200, { visits: [] }, { ETag: '"1"' }), reply(304));
  const api = createClient();
  assert.equal(await api.overview(), await api.overview());
  assert.equal(calls[1][1].headers['If-None-Match'], '"1"');
});

test('закінчився сеанс, немає зв\'язку, відмова з причиною', async () => {
  let lost = 0;
  const api = createClient({ onAuthLost: () => { lost += 1; } });
  server(reply(401, { detail: 'session' }), new TypeError('failed'), new Response('<html>', { status: 502 }), reply(503, { detail: 'offline' }), reply(409, { detail: 'changed' }));
  await assert.rejects(api.overview(), { status: 401 });
  assert.equal(lost, 1);
  await assert.rejects(api.overview(), { status: 0 });
  await assert.rejects(api.overview(), { status: 0 }); // сервер перезапускається
  await assert.rejects(api.confirm({ id: '1', seen: 'x' }), { status: 503, code: 'offline' });
  await assert.rejects(api.confirm({ id: '1', seen: 'x' }), { status: 409, code: 'changed' });
  assert.equal(lost, 1);
});

test('дії йдуть із заголовком кабінету, файл — перед повідомленням', async () => {
  const calls = server(reply(200, { id: 'f1' }), reply(200, { ok: true }));
  await createClient().sendMessage({ key: 'k', text: 'ок', file: Object.assign(new Blob(['x'], { type: 'image/png' }), { name: 'а.png' }) });
  assert.deepEqual(calls.map((c) => [c[0], c[1].headers['X-Cabinet']]), [['/api/cabinet/uploads', '1'], ['/api/cabinet/messages', '1']]);
  assert.deepEqual(JSON.parse(calls[1][1].body), { request_id: 'k', text: 'ок', file: { id: 'f1', name: 'а.png', type: 'image/png' } });
});
