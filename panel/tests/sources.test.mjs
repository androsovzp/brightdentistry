import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import { CATEGORIES, conversion, groupSources, labelError, periodOf, unknownShare } from '../src/lib/sources.js';

const src = (id, label, extra = {}) => ({ id, label, category: 'organic', active: true, code: `o${id}`, ...extra });

test('період з адреси: відомі ключі, інакше 30 днів', () => {
  assert.equal(periodOf('7').days, 7);
  assert.equal(periodOf('all').days, 0);
  assert.equal(periodOf(undefined).days, 30);
  assert.equal(periodOf('365').days, 30);
});

test('назва: порожня, задовга, така сама серед активних без огляду на регістр', () => {
  const all = [src(1, 'Instagram — профіль'), src(2, 'Старе', { active: false })];
  assert.equal(labelError('   ', all), 'Вкажіть назву');
  assert.match(labelError('х'.repeat(97), all), /Не довше/);
  assert.match(labelError('  instagram — ПРОФІЛЬ ', all), /вже є/);
  assert.equal(labelError('Instagram — профіль', all, 1), null); // своя назва
  assert.equal(labelError('старе', all), null); // архівні не заважають
});

test('групи: у порядку категорій, без порожніх, архів — лише на вимогу', () => {
  const all = [src(1, 'А', { category: 'entry' }), src(2, 'Б'), src(3, 'В', { category: 'paid', active: false })];
  assert.deepEqual(groupSources(all).map((g) => g.id), ['organic', 'entry']);
  assert.deepEqual(groupSources(all, { archived: true }).map((g) => g.id), ['organic', 'paid', 'entry']);
  assert.equal(CATEGORIES.at(-1)[0], 'entry'); // спосіб входу — завжди останній
});

test('частки від нових', () => {
  assert.deepEqual(conversion({ new: 8, linked: 2, booked: 1 }), { linked: '25%', booked: '12,5%' });
  assert.deepEqual(conversion({ new: 0, linked: 0, booked: 0 }), { linked: '—', booked: '—' });
  assert.equal(unknownShare({ total: 40, unknown: 10 }), '25%');
});

test('демо: бачать усі, змінює лише головний, ті самі відмови, що й сервер', async () => {
  const api = createDemoServer({ latency: 0 });
  const data = await api.sources(30);
  assert.equal(data.total - data.unknown, data.sources.reduce((a, s) => a + s.new, 0));
  assert.equal(data.sources.find((s) => s.system).link, null);
  await assert.rejects(api.sources(365), { status: 400, detail: 'period' });
  await assert.rejects(api.createSource({ category: 'paid', label: 'Тест' }), { status: 403 });

  api.demo.setRole('head');
  await assert.rejects(api.createSource({ category: 'organic', label: 'facebook' }), { status: 409, detail: 'label' });
  const { id } = await api.createSource({ category: 'paid', label: ' Реклама (тест) ' });
  const created = (await api.sources(7)).sources.find((s) => s.id === id);
  assert.equal(created.code, `ad${id}`);
  assert.equal(created.label, 'Реклама (тест)');

  const fb = data.sources.find((s) => s.code === 'fb');
  await api.changeSource(fb.id, { active: false });
  await api.createSource({ category: 'organic', label: 'Facebook' });
  await assert.rejects(api.changeSource(fb.id, { active: true }), { status: 409, detail: 'label' });
  await api.changeSource(fb.id, { label: 'Facebook (старе)', active: true });
  await assert.rejects(api.changeSource(data.sources.find((s) => s.system).id, { active: false }), { status: 409, detail: 'system' });
  assert.match(api.qrUrl(id, 'svg'), /^data:image\/svg\+xml/);
});
