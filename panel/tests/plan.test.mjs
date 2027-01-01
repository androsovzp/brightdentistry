import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import {
  capProblem, careRow, changeText, errorsOf, looksInternal, money, move, newStage, newWork, notIncluded, parseMoney, planTotal, same, setStageState, stageTotal, toBody, toForm, visible, warningsOf, workTotal,
} from '../src/lib/plan.js';
import { viewOf } from '../src/lib/patients.js';

const plain = (text) => text.replace(/\u00A0/g, ' ');
const now = Date.parse('2026-12-26T10:00:00Z');

test('гроші: копійки в текст і назад', () => {
  assert.equal(plain(money(3_350_000)), '33 500 грн');
  assert.equal(plain(money(1250)), '12,50 грн');
  assert.equal(parseMoney('1 500'), 150_000);
  assert.equal(parseMoney('12.5'), 1250);
  assert.equal(parseMoney('12,05'), 1205);
  assert.equal(parseMoney('0'), 0);
  for (const bad of ['', 'абв', '-5', '1.234', '1000001']) assert.equal(parseMoney(bad), null, bad);
});

test('суми рахуємо так само, як сервер', () => {
  const body = toBody({ title: 'П', doctor: '', curator: '', stages: [
    { ...newStage(), name: 'Огляди', works: [{ ...newWork(), name: 'Огляд', qty: '5', price: '900' }, { ...newWork(), name: 'Гігієна', price: '1000', discount: '10' }] },
    { ...newStage(), name: 'Імплант' },
  ] });
  assert.equal(stageTotal(body.stages[0]), 540_000);
  assert.deepEqual(planTotal(body), { total: 540_000, done: null, ahead: 540_000, without: [2] });
  assert.equal(workTotal({ price: 333, qty: 1, discount: 50 }), 167); // пів копійки — догори, як у services/plans.py
  assert.equal(workTotal({ price: null, qty: 1, discount: 0 }), null);
  assert.equal(planTotal({ stages: [] }).total, null);
});

test('форма повертає той самий зміст, що прийшов із сервера', () => {
  const cc = { ids: ['1', '2'], name: 'Р', tooth: '36', qty: 2, price: 12_000, discount: 5 };
  const body = { title: 'План', doctor: 'Л', curator: '', skipped: ['9'], cap: true, basis: 'council', basis_on: '2026-12-20', stages: [{ name: 'Е', state: 'now', text: '', time: '', optional: false, cost: 'visits', later: '', cc: '3', works: [{ name: 'Р', tooth: '36', qty: 2, price: 12_050, discount: 5, cc }] }] };
  assert.deepEqual(toBody(toForm(body)), body);
  // сервер віддає поля в іншому порядку: це не «незбережені зміни»
  const turned = JSON.parse(JSON.stringify(body), (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v));
  assert.ok(same(toBody(toForm(turned)), toBody(toForm(body))));
});

test('без назви, ціни чи з чудернацькою кількістю не зберегти', () => {
  const form = { title: ' ', doctor: '', curator: '', stages: [{ ...newStage(), works: [{ ...newWork(), qty: '0', discount: '101' }] }] };
  assert.deepEqual(Object.keys(errorsOf(toBody(form))), ['title', '0.name', '0.0.name', '0.0.price', '0.0.qty', '0.0.discount']);
});

test('назви для себе помічаємо, звичайні — ні', () => {
  for (const x of ['імпл 36?? після КТ, уточн.', 'Коронка, узгодити', 'конс. ортодонта']) assert.ok(looksInternal(x), x);
  for (const x of ['Імплант на місці зуба 36', 'Зняття брекетів і закріплення результату', 'Консультація ортодонта', 'КТ двох щелеп', 'Видалення зуба', 'Вирівнювання зубів']) assert.ok(!looksInternal(x), x);
  const [first] = warningsOf({ stages: [{ name: 'Огляд', text: 'є', cost: 'shown', works: [{ name: 'Огляд', price: 0 }] }] });
  assert.match(first, /ціну 0 грн/);
});

test('триває лише один етап, порядок міняємо кнопками', () => {
  const stages = [{ state: 'now' }, { state: 'next' }, { state: 'next' }];
  assert.deepEqual(setStageState(stages, 1, 'now').map((s) => s.state), ['done', 'now', 'next']);
  assert.deepEqual(setStageState([{ state: 'next' }, { state: 'now' }], 0, 'now').map((s) => s.state), ['now', 'next']);
  assert.deepEqual(move(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
  assert.deepEqual(move(['a', 'b'], 1, 1), ['a', 'b']);
});

test('зміни й невизначена вартість — словами', () => {
  assert.equal(plain(changeText({ kind: 'sum', stage: 3, name: 'Огляди', was: 450_000, now: 540_000 })), 'Етап 3 «Огляди»: 5 400 грн замість 4 500 грн');
  assert.equal(changeText({ kind: 'state', stage: 1, name: 'Огляд', state: 'done' }), 'Етап 1 «Огляд»: виконано');
  assert.equal(notIncluded([4, 5]), 'Етапи 4 і 5 сюди не входять');
  assert.equal(notIncluded([]), null);
});

test('доступ до лікування — окремо від кабінету', () => {
  const chat = (care, reason = null) => ({ name: 'Марія', cabinet: { care, reason } });
  assert.equal(careRow({ name: 'Марія', cabinet: { care: null } }, now), null); // плани вимкнено на сервері
  assert.deepEqual(careRow(chat({ at: null, refusal: null }), now).action, { open: true, label: 'Відкрити лікування' });
  assert.equal(careRow(chat({ at: now, refusal: null }), now).action.open, false);
  const teen = careRow(chat({ at: null, refusal: 'teen' }), now);
  assert.equal(teen.action, null);
  assert.match(teen.note, /вже 14/);
  assert.equal(careRow(chat({ at: null, refusal: 'clinic' }, 'clinic'), now), null); // закрито весь кабінет: про це вже сказано
});

test('адреса плану', () => {
  assert.deepEqual(viewOf(['patients', 'p1', 'plan', '3']), { view: 'plan', id: 'p1', plan: '3' });
  assert.deepEqual(viewOf(['patients', 'p1', 'plan']), { view: 'card', id: 'p1' });
});

test('демо: чернетка → погодження → публікація, правка скасовує погодження', async () => {
  const api = createDemoServer({ now: () => now, latency: 0 });
  const body = toBody(toForm((await api.plan('p1', 1)).body));
  const p = await api.createPlan('p1', { ...body, title: 'Новий' });
  assert.equal(p.status, 'draft');
  await assert.rejects(api.publishPlan('p1', p.id, 1), (e) => e.detail === 'approve');
  assert.equal((await api.submitPlan('p1', p.id, 1)).status, 'waiting');
  assert.equal((await api.approvePlan('p1', p.id, 1, 'Зразкова О. І.')).status, 'approved');
  const saved = await api.savePlan('p1', p.id, 1, { ...body, title: 'Новий план' });
  assert.deepEqual([saved.status, saved.approved, saved.rev], ['draft', null, 2]);
  await assert.rejects(api.savePlan('p1', p.id, 1, body), (e) => e.detail === 'edited');
  await api.approvePlan('p1', p.id, 2, 'Зразкова О. І.');
  const done = await api.publishPlan('p1', p.id, 2);
  assert.deepEqual([done.status, done.version, done.sent], ['published', 1, 1]);
  assert.equal((await api.hidePlan('p1', p.id)).status, 'hidden');
  assert.equal((await api.submitPlan('p1', p.id, 2)).status, 'waiting');
  assert.equal((await api.patient('p1')).plans[0].title, 'Новий план');
});

test('етап без цін: роботи лишаються, суми й помилок у цінах немає', () => {
  const form = { title: 'П', doctor: '', curator: '', stages: [{ ...newStage(), name: 'Видалення', cost: 'later', works: [{ ...newWork(), name: 'Видалення', tooth: '18', discount: 'абв' }] }] };
  const body = toBody(form);
  assert.deepEqual(errorsOf(body), {});
  assert.equal(stageTotal(body.stages[0]), null);
  const priced = toBody({ ...form, stages: [{ ...form.stages[0], works: [{ ...newWork(), name: 'Видалення', tooth: '18', price: '900', discount: '10' }] }] });
  assert.deepEqual(visible(priced), visible(body)); // пацієнт прихованої ціни не бачить, погодження вона не скасовує
});

test('розпочатий етап уже не «за потреби», виконаний показує ціну', () => {
  const stages = [{ state: 'next', optional: true, cost: 'visits', works: [{ price: '900' }] }, { state: 'next', optional: true, cost: 'later', works: [] }];
  const done = setStageState(stages, 0, 'done');
  assert.deepEqual([done[0].optional, done[0].cost, done[1]], [false, 'shown', stages[1]]);
  assert.equal(setStageState(stages, 1, 'done')[1].cost, 'later'); // робіт немає, показувати нічого
});

test('ціна не зросте: сума в кожному етапі й не більша за пообіцяну', () => {
  const body = (price, more = {}) => toBody({ title: 'Наркоз', doctor: '', curator: '', cap: true, stages: [{ ...newStage(), name: 'Е', works: [{ ...newWork(), name: 'Р', price }] }], ...more });
  assert.equal(capProblem(body('1000'), null), null);
  assert.equal(capProblem(body('900'), 100_000), null);
  assert.match(plain(capProblem(body('1001'), 100_000)), /1 001 грн більша за пообіцяну/);
  assert.match(capProblem(body('900', { cap: false }), 100_000), /поверніть позначку/);
  assert.match(capProblem(body('900', { stages: [{ ...newStage(), name: 'Е' }] }), null), /Без суми: 1/);
  assert.equal(capProblem(body('900', { cap: false }), null), null);
});

test('демо: межу ціни не перевищити й не зняти після публікації', async () => {
  const api = createDemoServer({ now: () => now, latency: 0 });
  const body = { ...toBody(toForm((await api.plan('p1', 1)).body)), cap: true };
  const p = await api.createPlan('p1', body);
  await assert.rejects(api.submitPlan('p1', p.id, 1), (e) => e.detail === 'cap_open');
  const full = { ...body, stages: body.stages.filter((s) => s.works.length) };
  await api.savePlan('p1', p.id, 1, full);
  await api.approvePlan('p1', p.id, 2, 'Зразкова О. І.');
  assert.equal((await api.publishPlan('p1', p.id, 2)).ceiling, planTotal(full).total);
  await api.savePlan('p1', p.id, 2, { ...full, cap: false });
  await assert.rejects(api.approvePlan('p1', p.id, 3, 'Зразкова О. І.'), (e) => e.detail === 'cap_off');
});
