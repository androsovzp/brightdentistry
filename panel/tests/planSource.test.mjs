import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import { emptyForm, toBody, toForm, visible, warningsOf } from '../src/lib/plan.js';
import {
  addStage, autoPlan, compare, diffText, doneDay, doneLeft, doneStage, dropStage, dropWork, formFrom, keepOurs, ownChanges, resetWork, skip, skippedLeft, takeChange, unlink,
} from '../src/lib/planSource.js';

const plain = (text) => text.replace(/\u00A0/g, ' ');
const work = (ids, name, price, more = {}) => ({ ids, name, tooth: '', qty: ids.length, price: price * 100, discount: 0, ...more });
const src = (stages, done = [], more = []) => ({ at: 0, plans: [{ id: '1', title: 'План лікування', doctor: 'Л', stages }, ...more], done });
const A = work(['1', '2'], 'Огляд', 900, { discount: 10 });
const B = work(['3'], 'Пломба', 1500, { tooth: '36' });
const stage = (works, id = '10', name = 'Терапія') => ({ id, name, at: 0, works });
const start = src([stage([A, B])]);
const form = () => formFrom(autoPlan(start), 'Куратор');
const kinds = (f, s) => compare(toBody(f), s).map((d) => d.kind);
const setWork = (f, j, patch) => ({ ...f, stages: f.stages.map((s) => ({ ...s, works: s.works.map((w, n) => (n === j ? { ...w, ...patch } : w)) })) });

test('новий план із ClinicCards збігається з ним, і форма повертає той самий зміст', () => {
  const body = toBody(form());
  assert.deepEqual(body.stages[0].works.map((w) => [w.name, w.qty, w.price, w.discount, w.cc.ids]), [['Огляд', 2, 90_000, 10, ['1', '2']], ['Пломба', 1, 150_000, 0, ['3']]]);
  assert.deepEqual(compare(body, start), []);
  assert.deepEqual(toBody(toForm(body)), body);
  assert.equal(autoPlan(src([stage([A])], [], [{ id: '2', title: 'Б', doctor: '', stages: [] }])), null); // планів кілька — вибирає людина
});

test('своя ціна чи назва — не розбіжність, але видно, що в ClinicCards, і можна повернути', () => {
  const f = setWork(form(), 1, { name: 'Лікування карієсу', price: '1400' });
  assert.deepEqual(kinds(f, start), []);
  const w = toBody(f).stages[0].works[1];
  assert.deepEqual(ownChanges(w).map(([, t]) => plain(t)), ['назва «Пломба»', 'ціна 1 500 грн']);
  assert.match(plain(warningsOf(toBody(f))[0]), /1 400 грн, а в ClinicCards 1 500 грн/);
  assert.deepEqual(ownChanges(toBody(resetWork(f, 0, 1)).stages[0].works[1]), []);
});

test('ціну змінили в ClinicCards: беремо нову, а своє лишається своїм', () => {
  const next = src([stage([A, { ...B, price: 170_000 }])]);
  const f = setWork(form(), 1, { name: 'Лікування карієсу' });
  const [d] = compare(toBody(f), next);
  assert.equal(plain(diffText(d)), '«Лікування карієсу»: у ClinicCards тепер ціна 1 700 грн');
  const taken = toBody(takeChange(f, toBody(f), d)).stages[0].works[1];
  assert.deepEqual([taken.name, taken.price, taken.cc.price], ['Лікування карієсу', 170_000, 170_000]);
  assert.deepEqual(kinds(takeChange(f, toBody(f), d), next), []);
  const kept = keepOurs(f, d);
  assert.deepEqual([toBody(kept).stages[0].works[1].price, kinds(kept, next)], [150_000, []]);
  assert.deepEqual(visible(toBody(kept)), visible(toBody(f))); // погодження лікаря лишається чинним
});

test('одну з двох однакових робіт змінили — у плані стає дві', () => {
  const next = src([stage([{ ...A, ids: ['1'], qty: 1 }, { ...A, ids: ['2'], qty: 1, price: 100_000 }, B])]);
  const f = form();
  const [d] = compare(toBody(f), next);
  const after = takeChange(f, toBody(f), d);
  assert.deepEqual(toBody(after).stages[0].works.map((w) => [w.name, w.qty, w.price]), [['Огляд', 1, 90_000], ['Огляд', 1, 100_000], ['Пломба', 1, 150_000]]);
  assert.deepEqual(kinds(after, next), []);
});

test('виконане: ціна в акті вже зі знижкою, тож це не зміна', () => {
  const act = (w) => ({ ...w, price: Math.round((w.price * (100 - w.discount)) / 100), discount: 0 });
  const part = src([stage([{ ...A, ids: ['2'], qty: 1 }, B])], [{ day: '2026-11-25', works: [act({ ...A, ids: ['1'], qty: 1 })] }]);
  assert.deepEqual(kinds(form(), part), []);
  assert.equal(doneDay(toBody(form()).stages[0].works[0], part), null); // зроблено лише один огляд із двох
  const all = src([], [{ day: '2026-11-30', works: [act(B)] }, { day: '2026-11-25', works: [act(A)] }]);
  assert.deepEqual(compare(toBody(form()), all).map(diffText), ['Етап 1 «Терапія»: у ClinicCards усі роботи виконано']);
  assert.equal(doneDay(toBody(form()).stages[0].works[1], all), '2026-11-30');
});

test('зниклу роботу прибираємо або лишаємо своєю', () => {
  const next = src([stage([A])]);
  const [d] = compare(toBody(form()), next);
  assert.equal(d.kind, 'gone');
  assert.deepEqual(kinds(dropWork(form(), d.i, d.j), next), []);
  const own = unlink(form(), d.i, d.j);
  assert.deepEqual([toBody(own).stages[0].works[1].cc, kinds(own, next)], [null, []]);
});

test('нове додаємо у свій етап; від чого відмовилися, більше не пропонуємо, але можна повернути', () => {
  const C = work(['4'], 'Коронка', 9000);
  const next = src([stage([A, B, C]), stage([work(['5'], 'Чистка', 2000)], '11', 'Гігієна')]);
  const [one, two] = compare(toBody(form()), next);
  assert.deepEqual([one.stage.works.map((w) => w.name), two.stage.name], [['Коронка'], 'Гігієна']);
  let f = addStage(form(), one.stage);
  assert.deepEqual([f.stages.length, f.stages[0].works.length], [1, 3]);
  f = skip(f, ['5']);
  assert.deepEqual(kinds(f, next), []);
  const [back] = skippedLeft(toBody(f), next);
  f = addStage(f, back);
  assert.deepEqual([f.stages.map((s) => s.name), f.skipped], [['Терапія', 'Гігієна'], []]);
  f = dropStage(f, 1); // прибраний етап теж не пропонуємо знову
  assert.deepEqual([f.skipped, kinds(f, next)], [['5'], []]);
});

test('виконане додаємо лише вручну: перед тим, що попереду', () => {
  const s = src([stage([B])], [{ day: '2026-11-25', works: [work(['7'], 'Огляд', 500)] }]);
  const f = formFrom(autoPlan(s), '');
  assert.deepEqual(kinds(f, s), []);
  const [d] = doneLeft(toBody(f), s);
  const after = addStage(f, doneStage(d), 'done');
  assert.deepEqual(after.stages.map((x) => x.state), ['done', 'next']);
  assert.match(after.stages[0].name, /25 листопада 2026/);
  assert.deepEqual(doneLeft(toBody(after), s), []);
  assert.equal(addStage(emptyForm(), doneStage(d), 'done').stages.length, 1); // порожній перший етап зникає
});

test('демо: звірка не скасовує погодження, своя правка скасовує', async () => {
  const now = Date.parse('2026-12-26T10:00:00Z');
  const api = createDemoServer({ now: () => now, latency: 0 });
  const source = await api.planSource('p1');
  const plan = await api.plan('p1', 1);
  const f = toForm(plan.body);
  const diffs = compare(toBody(f), source);
  assert.deepEqual(diffs.map((d) => d.kind), ['changed', 'added']);
  await api.approvePlan('p1', 1, plan.rev, 'Зразкова О. І.');
  const checked = skip(keepOurs(f, diffs[0]), ['721', '722']);
  const saved = await api.savePlan('p1', 1, plan.rev, toBody(checked));
  assert.deepEqual([saved.status, saved.rev, compare(saved.body, source)], ['approved', plan.rev, []]);
  assert.equal((await api.savePlan('p1', 1, plan.rev, toBody(takeChange(f, toBody(f), diffs[0])))).status, 'changed');
  assert.deepEqual((await api.planSource('p9')).plans, []);
});
