import assert from 'node:assert/strict';
import test from 'node:test';
import { size, split } from '../src/lib/files.js';
import { dayLabel, dayTitle, leaf, moment, range, sameDay } from '../src/lib/time.js';
import { askedText, googleUrl, nearest, sentLines, wishText } from '../src/lib/visits.js';

const at = (s) => Date.parse(s);
const START = at('2026-12-25T14:30:00+02:00');

test('час київський, хоч де людина', () => {
  assert.equal(range(START, START + 3_600_000), '14:30–15:30');
  assert.equal(dayTitle(START), "25 грудня, п'ятниця");
  assert.deepEqual(leaf(START), { day: 'пт', num: 25, month: 'грудня' });
  assert.equal(leaf(at('2026-11-16T11:00:00+02:00'), true).month, 'лист.');
  assert.equal(range(at('2026-07-01T09:00:00+03:00')), '09:00'); // літній час
  assert.ok(!sameDay(at('2026-12-25T23:59:00+02:00'), at('2026-12-26T00:00:00+02:00')));
});

test('підписи днів', () => {
  const now = at('2026-12-26T00:30:00+02:00');
  assert.equal(dayLabel(now, now), 'Сьогодні');
  assert.equal(dayLabel(START, now), 'Вчора');
  assert.equal(dayLabel(at('2025-12-20T12:00:00+02:00'), now), '20 грудня 2025');
  assert.equal(moment(START, now), '25 грудня, 14:30');
  assert.equal(moment(now, now), '00:30');
});

test('найближчий день: лише чинні візити відкритої картки', () => {
  const v = (id, card, start, status = 'planned') => ({ id, card, start, status });
  const day = 86_400_000;
  const list = [v(1, 'a', START - day, 'cancelled'), v(2, 'b', START), v(3, 'a', START), v(4, 'a', START + 5_400_000, 'confirmed'), v(5, 'a', START + day)];
  assert.deepEqual(nearest(list, 'a').map((x) => x.id), [3, 4]);
  assert.deepEqual(nearest(list, 'z'), []);
});

test('що людина передала', () => {
  assert.equal(wishText({ days: [3, 1], part: 'evening' }), 'Зручно: вівторок, четвер, увечері.');
  assert.equal(wishText({ days: [], part: 'morning' }), 'Зручно зранку.');
  assert.equal(wishText({ days: [], part: null }), 'Зручно будь-коли.');
  assert.deepEqual(sentLines({ action: 'cancel', reason: 'illness', comment: 'грип' }), ['Скасувати візит.', 'Причина: Хвороба.', 'Коментар: грип']);
  assert.match(askedText({ start: START, asked: { action: 'cancel' } }), /25 грудня поки в силі.*скасування/);
});

test('у календарі немає лікаря', () => {
  const url = new URL(googleUrl({ start: START, end: START + 3_600_000, doctor: 'Зразкова' }, 'Вінниця'));
  assert.equal(url.searchParams.get('dates'), '20261225T123000Z/20261225T133000Z');
  assert.ok(!decodeURIComponent(url.href).includes('Зразкова'));
});

test('довгий текст іде перед файлами, короткий — підписом до першого', () => {
  assert.deepEqual(split('ок', ['a', 'b']), [{ text: 'ок', file: 'a' }, { text: '', file: 'b' }]);
  assert.deepEqual(split('я'.repeat(901), ['a']).map((m) => [m.text.length, m.file]), [[901, undefined], [0, 'a']]);
  assert.deepEqual(split('ок', []), [{ text: 'ок' }]);
  assert.equal(size(2_202_009), '2,1 МБ');
});
