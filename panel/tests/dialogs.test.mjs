import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import {
  formatDuration, formatSize, isForeign, leaderOf, matchesQuery, needsReplyCount, previewText, queueOf, rowBadge, sortDialogs, splitReply, waitingSince,
} from '../src/lib/dialogs.js';
import { formatDay, formatMoment, formatWaiting } from '../src/lib/time.js';
import { plural } from '../src/lib/plural.js';

const server = () => createDemoServer({ latency: 1 });
const find = (api, name) => api.getState().dialogs.find((d) => d.patient.name === name);

test('кожна розмова рівно в одній черзі', () => {
  const { dialogs, meId } = server().getState();
  const count = { unassigned: 0, mine: 0, others: 0, closed: 0 };
  dialogs.forEach((d) => { count[queueOf(d, meId)] += 1; });
  assert.deepEqual(count, { unassigned: 4, mine: 12, others: 3, closed: 2 });
  assert.equal(needsReplyCount(dialogs, meId), 7);
});

test('спершу ті, хто чекає найдовше; очікування рахуємо від першого повідомлення без відповіді', () => {
  const api = server();
  const { dialogs, meId } = api.getState();
  const names = (q) => sortDialogs(dialogs.filter((d) => queueOf(d, meId) === q)).map((d) => d.patient.name);
  assert.deepEqual(names('unassigned'), ['Марія Вигадана', 'Олег Зразковий', 'Світлана Пробна', 'Ірина Прикладна']);
  assert.equal(names('mine')[0], 'Наталія Довгопрізвищна-Вигаданська');
  const maria = find(api, 'Марія Вигадана');
  assert.equal(waitingSince(maria), maria.items.find((i) => i.dir === 'in').at);
});

test('відповідь у нічийній розмові бере її на мене і знімає очікування', async () => {
  const api = server();
  const { id } = find(api, 'Марія Вигадана');
  await api.reply(id, 'Так, можна');
  await api.demo.delivered();
  const d = find(api, 'Марія Вигадана');
  assert.equal(queueOf(d, 1), 'mine');
  assert.equal(d.awaitingReply, false);
  assert.equal(rowBadge(d), 'in_work');
  assert.equal(previewText(d, 1, {}), 'Ви: Так, можна');
  // Відкликана в групі з гілками відповідь — не збій доставки
  const withdrawn = { ...d, items: d.items.map((i, n) => (n === d.items.length - 1 ? { ...i, delivery: 'deleted' } : i)) };
  assert.equal(rowBadge(withdrawn), 'in_work');
});

test('пацієнт написав, поки відповідь надсилалася: розмова далі чекає', async () => {
  const api = createDemoServer({ latency: 20 });
  const { id } = find(api, 'Богдан Умовний');
  await api.reply(id, 'Чекаємо');
  await new Promise((r) => { setTimeout(r, 5); });
  api.demo.patientWrites(id, 'Ще питання');
  await api.demo.delivered();
  assert.equal(find(api, 'Богдан Умовний').awaitingReply, true);
});

test('недоставлена відповідь видна в черзі', async () => {
  const api = server();
  const { id } = find(api, 'Катерина Взірцева');
  await api.reply(id, 'Перевірка');
  await api.demo.delivered();
  assert.equal(rowBadge(find(api, 'Катерина Взірцева')), 'failed');
});

test('закриту розмову колеги можна підхопити відповіддю', async () => {
  const api = server();
  const d = find(api, 'Галина Схематична');
  assert.equal(d.assigneeId, 2);
  assert.equal(leaderOf(d), null);
  assert.equal(isForeign(d, 1), false);
  await api.reply(d.id, 'Добрий день');
  assert.equal(queueOf(find(api, 'Галина Схематична'), 1), 'mine');
  assert.equal(isForeign({ ...d, status: 'in_work' }, 1), true);
});

test('закрита розмова відкривається, коли пацієнт пише', () => {
  const api = server();
  const { id } = find(api, 'Юрій Зразок');
  api.demo.patientWrites(id, 'А о котрій візит?');
  const d = find(api, 'Юрій Зразок');
  assert.equal(queueOf(d, 1), 'mine');
  assert.ok(d.items.some((i) => i.kind === 'reopened'));
  assert.equal(waitingSince(d), d.items.at(-1).at);
});

test("без зв'язку відповідь відхиляється, розмова не змінюється", async () => {
  const api = server();
  api.demo.toggle('online');
  const before = find(api, 'Марія Вигадана');
  await assert.rejects(api.reply(before.id, 'Так'), { name: 'OfflineError' });
  assert.equal(find(api, 'Марія Вигадана'), before);
});

test('пошук: ім\'я, телефон, текст', () => {
  const maria = find(server(), 'Марія Вигадана');
  assert.ok(matchesQuery(maria, 'вигад'));
  assert.ok(matchesQuery(maria, '00 000 00 01'));
  assert.ok(matchesQuery(maria, 'четвер'));
  assert.ok(!matchesQuery(maria, 'парковка'));
});

test('час — київський', () => {
  const now = Date.parse('2026-12-20T12:00:00Z'); // 14:00 у Києві
  assert.equal(formatMoment(Date.parse('2026-12-20T11:05:00Z'), now), '13:05');
  assert.equal(formatMoment(Date.parse('2026-12-19T16:20:00Z'), now), 'вчора, 18:20');
  assert.equal(formatDay(Date.parse('2026-12-19T22:30:00Z'), now), 'Сьогодні'); // 00:30 за Києвом
  assert.equal(formatDay(Date.parse('2026-12-18T10:00:00Z'), now), '18 грудня');
  assert.equal(formatWaiting(now - 25 * 60_000, now), 'чекає 25 хв');
  assert.equal(formatWaiting(now - 130 * 60_000, now), 'чекає 2 год');
});

test('відмінювання', () => {
  assert.equal(plural(1, 'нова', 'нові', 'нових'), '1\u00A0нова');
  assert.equal(plural(3, 'нова', 'нові', 'нових'), '3\u00A0нові');
  assert.equal(plural(11, 'нова', 'нові', 'нових'), '11\u00A0нових');
});

test('відповідь із файлами: текст — підпис першого, довгий іде окремо', () => {
  const files = [{ name: 'а' }, { name: 'б' }];
  assert.deepEqual(splitReply('Привіт'), [{ text: 'Привіт' }]);
  assert.deepEqual(splitReply('Привіт', files), [{ text: 'Привіт', file: files[0], signed: true }, { text: '', file: files[1], signed: false }]);
  const long = 'а'.repeat(901);
  assert.deepEqual(splitReply(long, files.slice(0, 1)), [{ text: long }, { text: '', file: files[0], signed: false }]);
});

test('розмір і тривалість', () => {
  assert.deepEqual([0, 300, 348_000, 1_258_000, 50 * 1024 * 1024].map(formatSize), ['', '1 КБ', '340 КБ', '1,2 МБ', '50 МБ']);
  assert.deepEqual([4, 84, 600].map(formatDuration), ['0:04', '1:24', '10:00']);
});
