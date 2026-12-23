import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import {
  delta, formatDuration, formatValue, KPIS, labelEvery, niceScale, presetOf, presetRange, rangeError, rangeLabel, toCsv, valueParts,
} from '../src/lib/stats.js';

const kpi = (key) => KPIS.find((k) => k.key === key);
const nb = (s) => s.replace(/\s/g, ' '); // Intl ставить нерозривні пробіли

test('період: останні N днів і перевірка тих самих правил, що на сервері', () => {
  assert.deepEqual(presetRange(30, '2026-12-22'), { from: '2026-11-23', to: '2026-12-22' });
  assert.deepEqual(presetRange(7, '2026-03-03'), { from: '2026-02-25', to: '2026-03-03' });
  assert.equal(presetOf('2026-11-23', '2026-12-22', '2026-12-22'), 'month');
  assert.equal(presetOf('2026-11-23', '2026-12-21', '2026-12-22'), null);
  assert.equal(rangeError('2026-12-01', '2026-12-22', '2026-12-22'), null);
  assert.equal(rangeError('2026-12-10', '2026-12-01', '2026-12-22'), 'Початок пізніше за кінець');
  assert.equal(rangeError('2026-12-01', '2026-12-23', '2026-12-22'), 'Кінець періоду — не пізніше за сьогодні');
  assert.equal(rangeError('2025-12-21', '2026-12-22', '2026-12-22'), 'Не довше за рік');
  assert.equal(rangeError('2025-12-22', '2026-12-22', '2026-12-22'), null); // 366 днів — ще можна
  assert.equal(rangeError('', '2026-12-22', '2026-12-22'), 'Оберіть обидві дати');
});

test('числа: час, відсотки, гроші, порожнє', () => {
  assert.equal(formatDuration(45), '45 с');
  assert.equal(formatDuration(75), '1 хв 15 с');
  assert.equal(formatDuration(1200), '20 хв');
  assert.equal(formatDuration(5400), '1 год 30 хв');
  assert.equal(formatDuration(121 * 3600 + 56 * 60), '5 дн 2 год'); // не вміщувалося в картку
  assert.equal(formatDuration(47 * 3600 + 50 * 60), '2 дн');
  assert.deepEqual(valueParts('seconds', 121 * 3600 + 56 * 60), [['5', 'дн'], ['2', 'год']]);
  assert.deepEqual(valueParts('uah', 1250).map(([n, u]) => [nb(n), u]), [['1 250', 'грн']]);
  assert.deepEqual(valueParts('pct', 1.8), [['1,8%', '']]);
  assert.deepEqual(valueParts('seconds', null), [['—', '']]);
  assert.equal(formatValue('pct', 50), '50%');
  assert.equal(formatValue('pct', 12.5), '12,5%');
  assert.equal(formatValue('score', 40), '+40');
  assert.equal(nb(formatValue('uah', 12500)), '12 500 грн');
  assert.equal(formatValue('count', null), '—');
});

test('зміна до попереднього: частки в пунктах, кількості у відсотках, «краще» залежить від показника', () => {
  assert.deepEqual(delta(kpi('coverage'), { value: 50, prev: 40 }), { text: '+10 п. п.', dir: 'up', good: true });
  assert.deepEqual(delta(kpi('noShow'), { value: 8, prev: 10 }), { text: '−2 п. п.', dir: 'down', good: true });
  assert.deepEqual(delta(kpi('noShow'), { value: 12, prev: 10 }), { text: '+2 п. п.', dir: 'up', good: false });
  assert.deepEqual(delta(kpi('newUsers'), { value: 15, prev: 10 }), { text: '+50%', dir: 'up', good: true });
  assert.deepEqual(delta(kpi('newUsers'), { value: 3, prev: 0 }), { text: '+3', dir: 'up', good: true });
  assert.deepEqual(delta(kpi('dialogs'), { value: 30, prev: 20 }), { text: '+50%', dir: 'up', good: null });
  assert.deepEqual(delta(kpi('firstResponse'), { value: 600, prev: 1200 }), { text: '−50%', dir: 'down', good: true });
  assert.deepEqual(delta(kpi('csat'), { value: 90, prev: 90 }), { text: 'без змін', dir: 'flat', good: null });
  assert.equal(delta(kpi('csat'), { value: 90, prev: null }), null);
});

test('шкала й підписи графіка', () => {
  assert.deepEqual(niceScale(0), { top: 1, ticks: [0, 1] });
  assert.deepEqual(niceScale(7), { top: 10, ticks: [0, 5, 10] });
  assert.deepEqual(niceScale(40), { top: 40, ticks: [0, 20, 40] });
  assert.equal(niceScale(1).top, 1);
  const show = labelEvery(30);
  const shown = Array.from({ length: 30 }, (_, i) => i).filter(show);
  assert.ok(shown.includes(0) && shown.includes(29) && shown.length <= 8, String(shown));
  assert.equal(Array.from({ length: 5 }, (_, i) => i).filter(labelEvery(5)).length, 5);
  assert.equal(nb(rangeLabel('2026-11-23', '2026-12-22')), '23 лист. – 22 груд. 2026');
});

test('демо: статистика лише головному, неправильний період — відмова, CSV з усіма розділами', async () => {
  const api = createDemoServer({ now: () => Date.parse('2026-12-22T10:00:00+02:00'), latency: 0 });
  await assert.rejects(api.stats('2026-11-23', '2026-12-22'), { detail: 'head' });
  api.demo.setRole('head');
  await assert.rejects(api.stats('2026-12-10', '2026-12-01'), { detail: 'period' });
  const month = await api.stats('2026-11-23', '2026-12-22');
  assert.equal(month.bucket, 'day');
  assert.equal(month.trend.length, 30);
  assert.equal(month.prevFrom, '2026-10-24');
  assert.deepEqual(Object.keys(month.kpis).sort(), KPIS.map((k) => k.key).sort());
  assert.deepEqual(await api.stats('2026-11-23', '2026-12-22'), month); // ті самі дні — ті самі числа
  const year = await api.stats('2025-12-23', '2026-12-22');
  assert.equal(year.bucket, 'week');
  assert.ok(year.trend.length <= 54);

  const { cancels } = month;
  assert.equal(cancels.reasons.reduce((a, r) => a + r.n, 0), cancels.withReason);
  assert.ok(cancels.withReason <= cancels.cancelled && cancels.cancelled + cancels.moved < cancels.visits);

  const csv = toCsv(month);
  assert.ok(csv.startsWith('\uFEFFСтатистика Bright Dentistry;2026-11-23 – 2026-12-22'));
  for (const part of ['Нові люди в боті;', 'Джерело;Тип;', 'Кнопка меню;', 'Лікар;Оцінок;', 'Причина скасування: Хвороба;', 'Лікар;Візитів у розкладі;', 'Працівник;Відповіді;']) assert.ok(csv.includes(part), part);
  assert.ok(!/undefined|NaN/.test(csv));
  assert.ok(toCsv({ ...month, cancels: undefined }).includes('Лікар;Оцінок;')); // сервер ще без цього розділу
});
