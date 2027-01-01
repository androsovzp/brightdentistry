import assert from 'node:assert/strict';
import test from 'node:test';
import { basisText, changeText, costOf, laterText, money, notIncluded, progress, stageOf, workNote } from '../src/lib/plan.js';

const nb = (s) => s.replaceAll(' ', '\u00A0');

test('гроші: копійки, тисячі, нуль', () => {
  assert.equal(money(3_350_000), nb('33 500 грн'));
  assert.equal(money(123_456_705), nb('1 234 567,05 грн'));
  assert.equal(money(0), nb('0 грн'));
});

test('де людина зараз', () => {
  const s = (...states) => states.map((state, i) => ({ state, name: `${i + 1}` }));
  assert.deepEqual(progress(s('done', 'now', 'next')), { finished: false, at: 1, going: true, next: { state: 'next', name: '3' } });
  assert.equal(progress(s('done', 'next')).going, false); // ще не почали: наступний етап
  assert.equal(progress(s('done', 'now')).next, null);
  assert.equal(progress(s('done', 'done')).finished, true);
});

test('що не входить у суму і що змінилося', () => {
  assert.equal(notIncluded([]), null);
  assert.equal(notIncluded([4]), 'Етап 4 сюди не входить');
  assert.equal(notIncluded([2, 4, 5]), 'Етапи 2, 4 і 5 сюди не входять');
  assert.equal(changeText({ kind: 'sum', stage: 3, name: 'Огляди', was: 450_000, now: 540_000 }), `Етап 3 «Огляди»: ${nb('5 400 грн')} замість ${nb('4 500 грн')}`);
  assert.match(changeText({ kind: 'sum', stage: 4, name: 'Імплант', was: null, now: 100 }), /визначено вартість/);
  assert.match(changeText({ kind: 'state', stage: 1, name: 'А', state: 'done' }), /виконано/);
  assert.equal(workNote({ qty: 6, price: 90_000, discount: 10 }), `6 × ${nb('900 грн')} · Знижка 10%`);
});

test('етап «за потреби» не видаємо за наступний, поки є обов\'язкові', () => {
  const stages = [{ state: 'done' }, { state: 'next', optional: true }, { state: 'next', name: 'Б' }];
  assert.equal(progress(stages).at, 2);
  assert.equal(progress([{ state: 'now' }, ...stages.slice(1)]).next.name, 'Б');
  assert.equal(progress(stages.slice(0, 2)).at, 1);
  assert.equal(stageOf(stages, 2), 'етап 3 з 3, 1 з них — за потреби');
  assert.equal(stageOf([{}, {}], 0), 'етап 1 з 2');
});

test('виконане окремо від орієнтовного, а межа — на весь план', () => {
  const stages = [{ state: 'done' }, { state: 'next' }, { state: 'next' }];
  const plan = { stages, cap: false, total: 300, done: 100, ahead: 200, without: [3] };
  assert.deepEqual([costOf(plan).sum, costOf(plan).rows, costOf(plan).note], [200, [['Вже виконано', 100]], 'Етап 3 сюди не входить']);
  const cap = costOf({ ...plan, cap: true, without: [] });
  assert.equal(cap.sum, 300);
  assert.match(cap.label, /не більше ніж/);
  assert.equal(costOf({ ...plan, stages: [stages[0]], ahead: null }).sum, 100);
});

test('етап без суми й підстава плану — словами', () => {
  assert.match(laterText({ cost: 'visits', state: 'next' }), /Кожен візит оплачується окремо/);
  assert.equal(laterText({ cost: 'later', state: 'next', later: 'Після КТ' }), 'Після КТ');
  assert.equal(workNote({ qty: 2, price: null, discount: 0 }), 'Кількість: 2');
  assert.equal(basisText({ basis: 'council', basisOn: '2026-12-20' }), 'консиліуму 20.12.2026');
  assert.equal(basisText({ basis: null }), null);
  assert.match(changeText({ kind: 'sum', stage: 1, name: 'А', was: 100, now: null, cost: 'visits' }), /оплата за кожен візит/);
  assert.match(changeText({ kind: 'optional', stage: 1, name: 'А', optional: false }), /підтверджено/);
});
