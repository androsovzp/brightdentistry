import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import { cabinetRow } from '../src/lib/cabinet.js';
import {
  canAsk, dialogOf, formatBirthday, pageCount, PAGE_SIZE, reach, requestHint, sameTag, tagError, viewOf, visitDate,
} from '../src/lib/patients.js';

test('адреса: пошук, запити, картка (і людина з Telegram без картки)', () => {
  assert.deepEqual(viewOf(['patients']), { view: 'search' });
  assert.deepEqual(viewOf(['patients', 'requests']), { view: 'requests' });
  assert.deepEqual(viewOf(['patients', 'p12']), { view: 'card', id: 'p12' });
  assert.deepEqual(viewOf(['patients', 't9001']), { view: 'card', id: 't9001' });
});

test('дата народження і сторінки', () => {
  assert.equal(formatBirthday('1990-05-17'), '17.05.1990');
  assert.equal(formatBirthday(null), null);
  assert.equal(formatBirthday('17.05.1990'), '17.05.1990'); // уже людське — як є
  assert.equal(pageCount(0), 1);
  assert.equal(pageCount(PAGE_SIZE), 1);
  assert.equal(pageCount(PAGE_SIZE + 1), 2);
});

test('дата візиту: рік — лише не поточний, за Києвом', () => {
  const now = Date.parse('2026-12-22T14:00:00Z');
  assert.equal(visitDate(Date.parse('2026-12-15T09:20:00Z'), now), '15 груд., 11:20');
  assert.equal(visitDate(Date.parse('2027-05-10T08:00:00Z'), now), '10 трав. 2027, 11:00');
  assert.equal(visitDate(Date.parse('2026-12-31T22:30:00Z'), now), '1 січ. 2027, 00:30'); // у Києві вже новий рік
});

test('три ознаки словами, розмова — перша наявна', () => {
  const p = { telegram: true, linked: false, canWrite: true, chats: [{ dialogId: null }, { dialogId: 7 }] };
  assert.deepEqual(reach(p).map((r) => r.ok), [true, false, true]);
  assert.equal(reach(p)[1].no, "Картку не прив'язано");
  assert.equal(dialogOf(p), 7);
  assert.equal(dialogOf({ chats: [] }), null);
});

test('теги: порожній, задовгий, той самий без огляду на регістр', () => {
  assert.equal(tagError('  '), 'Вкажіть назву');
  assert.match(tagError('т'.repeat(49)), /Не довше/);
  assert.equal(tagError('VIP'), null);
  const tags = [{ id: 1, name: 'Ортодонтія' }];
  assert.equal(sameTag(' ортодонтІЯ ', tags).id, 1);
  assert.equal(sameTag('Імплантація', tags), null);
});

test('підказка до запиту залежить від кількості карток', () => {
  assert.match(requestHint({ candidates: [] }), /Не знайдено/);
  assert.match(requestHint({ candidates: [{}, {}] }), /батьки й діти/);
  assert.match(requestHint({ candidates: [{}] }), /чужу картку/);
});

test('демо: пошук за іменем і номером, люди без картки, фільтр за тегом', async () => {
  const api = createDemoServer({ latency: 0 });
  const all = await api.patients({});
  assert.equal(all.rows.length, PAGE_SIZE);
  assert.ok(all.total > PAGE_SIZE);
  assert.deepEqual(all.tgOnly, []); // без запиту — лише картки

  const family = await api.patients({ q: 'сидоренко' });
  assert.ok(['p40', 'p41'].every((id) => family.rows.some((r) => r.id === id)));
  assert.ok(family.rows.every((r) => /Сидоренко/.test(r.name)));
  const byPhone = await api.patients({ q: '000 77 77' });
  assert.deepEqual(byPhone.rows.map((r) => r.id).sort(), ['p40', 'p41']);

  const lina = await api.patients({ q: 'ліна' });
  assert.deepEqual(lina.tgOnly.map((u) => u.id), ['t9001']);
  assert.equal((await api.patients({ q: 'ліна', page: 1 })).tgOnly.length, 0);

  const tag = all.tags[0];
  const tagged = await api.patients({ tag: tag.id });
  assert.ok(tagged.rows.length > 0);
  assert.ok(tagged.rows.every((r) => r.tags.some((t) => t.id === tag.id)));
});

test('демо: нотатки, теги (новий — лише головний), зручний зв’язок, запрошення', async () => {
  const api = createDemoServer({ latency: 0 });
  const { id } = await api.addNote('p1', '  Дзвонити після 18:00 ');
  let card = await api.patient('p1');
  assert.equal(card.notes[0].text, 'Дзвонити після 18:00');
  assert.equal(card.notes[0].mine, true);
  await api.deleteNote('p1', id);
  await assert.rejects(api.deleteNote('p1', id), { status: 404, detail: 'note' });

  await assert.rejects(api.setTag('p1', { name: 'Новий тег' }), { status: 403, detail: 'head' });
  const existing = card.allTags.find((t) => !card.tags.some((x) => x.id === t.id));
  await api.setTag('p1', { tag: existing.id, on: true });
  card = await api.patient('p1');
  assert.ok(card.tags.some((t) => t.id === existing.id));
  await api.setTag('p1', { tag: existing.id, on: false });

  api.demo.setRole('head');
  await api.setTag('p1', { name: existing.name.toUpperCase() }); // та сама назва — той самий тег
  card = await api.patient('p1');
  assert.equal(card.allTags.filter((t) => t.name === existing.name).length, 1);
  assert.ok(card.tags.some((t) => t.id === existing.id));

  await api.setContact('p1', { channel: 'call', time: ' будні ' });
  assert.deepEqual((await api.patient('p1')).preferred, { channel: 'call', time: 'будні' });
  assert.match((await api.invite('p1')).link, /start=inv_/);
  await assert.rejects(api.patient('p999'), { status: 404, detail: 'patient' });
});

test('демо: запити на прив’язку, лічильник, ті самі відмови, що й сервер', async () => {
  const api = createDemoServer({ latency: 0 });
  assert.equal(api.getState().linkRequests, 3);
  const { requests } = await api.linkRequests();
  const one = requests.find((r) => r.candidates.length === 1);
  const two = requests.find((r) => r.candidates.length === 2);
  const none = requests.find((r) => r.candidates.length === 0);

  assert.deepEqual(await api.linkPatient(one.id, one.candidates[0].id, 'self'), { done: true });
  assert.equal(api.getState().linkRequests, 2);
  assert.ok((await api.patient(one.candidates[0].id)).linked);
  await assert.rejects(api.linkPatient(one.id, one.candidates[0].id, 'self'), { status: 409, detail: 'closed' });

  // Кілька карток: запит лишається відкритим, поки адміністратор не натисне «Готово»
  assert.deepEqual(await api.linkPatient(two.id, two.candidates[0].id, 'guardian'), { done: false });
  const still = (await api.linkRequests()).requests.find((r) => r.id === two.id);
  assert.deepEqual(still.candidates.map((c) => c.linked), [true, false]);
  await assert.rejects(api.closeRequest(two.id, 'rejected'), { status: 409, detail: 'linked' });
  await api.closeRequest(two.id, 'done');

  await api.closeRequest(none.id, 'rejected');
  assert.equal(api.getState().linkRequests, 0);
  assert.deepEqual((await api.linkRequests()).requests, []);
});

test('кабінет: стан кожної людини словами', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  const chat = (cabinet, relation = 'self') => ({ name: 'Марія', relation, cabinet: { chat: 1, allowed: true, reason: null, seenAt: null, devices: 0, closedAt: null, closedBy: null, ...cabinet } });
  assert.equal(cabinetRow({ name: 'Марія', cabinet: null }, now), null); // кабінет не підключено
  const open = cabinetRow(chat({ seenAt: now - 3_600_000, devices: 2 }, 'guardian'), now);
  assert.equal(open.who, 'Марія (опікун)');
  assert.deepEqual(open.lines, ['Востаннє в кабінеті: 13:00 · вхід діє: 2\u00A0пристрої']);
  assert.equal(open.action.open, false);
  assert.match(cabinetRow(chat({ allowed: false }), now).lines[1], /лише працівникам і тестувальникам/);
  const closed = cabinetRow(chat({ reason: 'clinic', closedAt: now, closedBy: 'Ганна Тестова' }), now);
  assert.equal(closed.lines[1], 'Доступ закрито: 14:00 · Ганна Тестова');
  assert.equal(closed.action.open, true);
  assert.equal(cabinetRow(chat({ reason: 'adult' }), now).action, null); // 18 років: команда цього не змінює
});

test('демо: закрити й відкрити доступ одному з двох опікунів', async () => {
  const api = createDemoServer({ latency: 0 });
  const [mom, dad] = (await api.patient('p10')).chats;
  await api.setCabinet('p10', mom.cabinet.chat, false);
  const after = (await api.patient('p10')).chats;
  assert.deepEqual(after.map((c) => c.cabinet.reason), ['clinic', null]);
  assert.equal(after[1].name, dad.name);
  await api.setCabinet('p10', mom.cabinet.chat, true);
  assert.equal((await api.patient('p10')).chats[0].cabinet.reason, null);
  await assert.rejects(() => api.setCabinet('p11', mom.cabinet.chat, false), { status: 404 });
});

test('анкета вручну: лише завершений візит, один раз', async () => {
  const api = createDemoServer({ latency: 0 });
  const p = await api.patient('p1');
  const done = p.visits.find((v) => v.status === 'VISITED');
  const ahead = p.visits.find((v) => v.ahead);
  assert.equal(canAsk(p, done), true);
  assert.equal(canAsk(p, ahead), false);
  assert.equal(canAsk({ ...p, canWrite: false }, done), false); // бота не підключено або заблоковано
  assert.equal(canAsk(p, { ...done, missing: true }), false);
  await assert.rejects(() => api.sendSurvey('p1', ahead.id), { status: 409, detail: 'unfinished' });
  await api.sendSurvey('p1', done.id);
  const after = await api.patient('p1');
  assert.equal(after.visits.find((v) => v.id === done.id).survey, 'sent');
  assert.equal(canAsk(after, after.visits.find((v) => v.id === done.id)), false);
  await assert.rejects(() => api.sendSurvey('p1', done.id), { status: 409, detail: 'asked' });
});
