import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import {
  copyText, dayLabel, filterRows, formatPhone, groupByDoctor, relativeDay, sharedPhones, shiftDay, summary, vanished,
} from '../src/lib/calls.js';
import { dayKey } from '../src/lib/time.js';

const row = (visit, extra = {}) => ({
  visit, at: Date.parse('2026-12-08T10:00:00+02:00'), doctor: 'Тестова Ірина Петрівна', title: 'Консультація',
  status: 'PLANNED', statusLabel: 'Заплановано', kind: 'todo', confirmedBy: null, reason: 'no_response', mark: null, version: 0,
  needCc: false, ccPending: false, calling: null, linked: true,
  patient: { id: `p-${visit}`, name: 'Марія Вигадана', phones: ['380000000001'], card: '1' },
  ...extra,
});

test('дні: зсув через межу місяця, підписи українською', () => {
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(dayLabel('2026-12-08'), '8 грудня, вівторок');
  assert.equal(relativeDay('2026-12-08', '2026-12-07'), 'Завтра, 8 грудня');
  assert.equal(relativeDay('2026-12-07', '2026-12-07'), 'Сьогодні, 7 грудня');
  assert.equal(relativeDay('2026-12-20', '2026-12-07'), '20 грудня');
});

test('телефон: формат і незнайомі номери', () => {
  assert.equal(formatPhone('380971234567'), '+380 97 123 45 67');
  assert.equal(formatPhone('48123456789'), '+48123456789');
});

test('підсумок: підтверджені не рахуються в дзвінки, відмічені — опрацьовані', () => {
  const rows = [
    row('a'), row('b', { kind: 'confirmed', confirmedBy: 'bot', reason: null }),
    row('c', { kind: 'done', mark: { result: 'miss' }, needCc: true }), row('d', { kind: 'confirmed', confirmedBy: 'cc', reason: null }),
  ];
  assert.deepEqual(summary(rows), { total: 4, confirmed: 2, toCall: 2, done: 1, left: 1, cc: 1 });
});

test('фільтри: лише кому дзвонити, лікар, причина, пошук за телефоном без +38', () => {
  const rows = [
    row('a'), row('b', { kind: 'confirmed', reason: null }), row('c', { kind: 'confirmed', reason: null, needCc: true }),
    row('d', { doctor: 'Інший Лікар', reason: 'cancel', patient: { id: 'x', name: 'Олег Зразковий', phones: ['380971234567'] } }),
  ];
  assert.deepEqual(filterRows(rows).map((r) => r.visit), ['a', 'c', 'd']); // підтверджене, що чекає ClinicCards, видно
  assert.deepEqual(filterRows(rows, { only: false }).map((r) => r.visit), ['a', 'b', 'c', 'd']);
  assert.deepEqual(filterRows(rows, { doctor: 'Інший Лікар' }).map((r) => r.visit), ['d']);
  assert.deepEqual(filterRows(rows, { reason: 'cancel' }).map((r) => r.visit), ['d']);
  assert.deepEqual(filterRows(rows, { query: '097 123' }).map((r) => r.visit), ['d']);
  assert.deepEqual(filterRows(rows, { query: 'олег' }).map((r) => r.visit), ['d']);
  assert.deepEqual(filterRows(rows, { cc: true, only: false }).map((r) => r.visit), ['c']);
});

test('групи за лікарями: лічильники за всіма візитами, рядки — лише видимі, за часом', () => {
  const at = (h) => Date.parse(`2026-12-08T${String(h).padStart(2, "0")}:00:00+02:00`);
  const all = [
    row('late', { at: at(15) }), row('early', { at: at(9) }), row('ok', { at: at(10), kind: 'confirmed' }),
    row('other', { at: at(8), doctor: 'Інший Лікар', needCc: true, kind: 'done' }),
  ];
  const groups = groupByDoctor(all.filter((r) => r.kind !== 'confirmed'), all);
  assert.deepEqual(groups.map((g) => [g.doctor, g.rows.map((r) => r.visit), g.total, g.left, g.cc]), [
    ['Інший Лікар', ['other'], 1, 0, 1],
    ['Тестова Ірина Петрівна', ['early', 'late'], 3, 2, 0],
  ]);
});

test('спільний номер: родина бачить одне одного, сам себе ні', () => {
  const rows = [
    row('m'), row('s', { patient: { id: 'p-s', name: 'Софія Вигадана', phones: ['380000000001'] } }),
    row('o', { patient: { id: 'p-o', name: 'Олег', phones: ['380000000002'] } }),
  ];
  const shared = sharedPhones(rows);
  assert.deepEqual(shared.m.map((x) => x.name), ['Софія Вигадана']);
  assert.deepEqual(shared.s.map((x) => x.name), ['Марія Вигадана']);
  assert.equal(shared.o, undefined);
});

test('список для копіювання: лише ті, кому ще дзвонити', () => {
  const text = copyText([row('a'), row('b', { kind: 'done', mark: { result: 'ok' } })], '2026-12-08');
  assert.match(text, /^Дзвінки на 8 грудня, вівторок/);
  assert.match(text, /Тестова Ірина Петрівна:\n10:00 Марія Вигадана \+380 00 000 00 01/);
  assert.equal(text.split('Марія').length, 2);
});

test('зниклі з розкладу: лише ті, кому ще не подзвонили', () => {
  const before = [row('a'), row('b', { kind: 'done' }), row('c')];
  assert.deepEqual(vanished(before, [row('c')]).map((r) => r.visit), ['a']);
});

test('демо: відмітка, чужа версія, колега на телефоні, лічильник у меню', async () => {
  const api = createDemoServer({ latency: 1 });
  const left = api.getState().callsLeft;
  const tomorrow = dayKey(Date.now() + 86_400_000); // день за Києвом, як у демо: після опівночі UTC ще показує вчорашній
  const { rows } = await api.callsDay(tomorrow);
  const free = rows.find((r) => r.kind === 'todo' && !r.calling);
  const { version } = await api.markCall(free.visit, { result: 'miss', seen: free.version });
  assert.equal(version, free.version + 1);
  assert.equal(api.getState().callsLeft, left - 1);
  await assert.rejects(api.markCall(free.visit, { result: 'ok', seen: free.version }), (e) => e.detail === 'changed');
  await api.markCall(free.visit, { result: null, seen: version }); // «Скасувати»
  assert.equal(api.getState().callsLeft, left);
  const busy = rows.find((r) => r.calling);
  if (busy) await assert.rejects(api.markCall(busy.visit, { result: 'ok', seen: busy.version }), (e) => e.detail === 'calling');
});

test('демо: завдання — ті самі правила, що в боті', async () => {
  const api = createDemoServer({ latency: 1 });
  const { tasks } = await api.callTasks('active');
  const colleague = tasks.find((t) => t.status === 'in_progress' && t.assigneeId !== api.getState().meId);
  await assert.rejects(api.taskAction(colleague.id, 'done'), (e) => e.detail === 'taken');
  await api.taskAction(colleague.id, 'grab');
  await api.taskAction(colleague.id, 'done');
  await assert.rejects(api.taskAction(colleague.id, 'dismiss'), (e) => e.detail === 'handled');
  assert.ok((await api.callTasks('done')).tasks.some((t) => t.id === colleague.id));
});
