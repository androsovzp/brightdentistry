import assert from 'node:assert/strict';
import test from 'node:test';
import { changeText, money, notIncluded, progress, workNote } from '../src/lib/plan.js';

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
