import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import { describe, subject } from '../src/lib/audit.js';
import { about, done, effect, LABEL, question, reminderReasons, TEST_MODE, testerAction, testersNote } from '../src/lib/settings.js';

const KEYS = ['auto_reminders_enabled', 'surveys_enabled', 'cliniccards_write_enabled', 'phone_autoconfirm_single', 'cabinet_public'];
const data = (test, { on = false, confirm = true, testers = 2, blocked = false } = {}) => ({
  testMode: { key: TEST_MODE, on: test, confirm: test }, flags: KEYS.map((key) => ({ key, on, confirm })),
  testers: Array(testers).fill({ patients: [{ id: 'p1' }], blocked }), linked: 21, due: { testers: 1, everyone: 4 }, leadHours: 48, sendFrom: '09:00', sendTo: '20:00',
});

test('кому пише бот — видно без натискання', () => {
  const key = 'auto_reminders_enabled';
  assert.equal(effect(key, false, data(true)), 'Зараз ніхто не отримує, навіть тестувальники.');
  assert.match(effect(key, true, data(true)), /карткою: 2\u00A0людини/);
  assert.match(effect(key, true, data(true, { testers: 0 })), /ніхто не отримує: діє тестовий режим/);
  assert.match(effect(key, true, data(true, { blocked: true })), /ніхто не отримує/);
  assert.match(testersNote(data(true)), /не отримують і ці люди/);
  assert.match(testersNote(data(true, { on: true })), /отримують лише ці люди/);
  assert.match(testersNote(data(false)), /список не діє/);
  assert.match(effect(key, true, data(false)), /усі, хто підключив картку: 21\u00A0картка/);
});

test('кожен перемикач має назву, опис і пояснення обох станів', () => {
  KEYS.forEach((key) => {
    assert.ok(LABEL[key] && about(key, data(true)));
    assert.ok(effect(key, true, data(true)) && effect(key, false, data(true)));
    assert.ok(question(key, true, data(false)).text);
    assert.equal(question(key, true, data(true, { confirm: false })), null); // питати чи ні, вирішує сервер
  });
});

test('відкрити для всіх: скільки людей і скільки нагадувань піде одразу', () => {
  const q = question(TEST_MODE, false, data(true, { on: true }));
  assert.match(q.text, /зараз — 21\u00A0картка/);
  assert.match(q.text, /4\u00A0візити/);
  assert.doesNotMatch(question(TEST_MODE, false, data(true)).text, /візит/); // нагадування вимкнено — одразу нічого не піде
  assert.equal(question(TEST_MODE, true, data(false)), null);
  assert.match(done('auto_reminders_enabled', true, data(true)), /піде: 1\u00A0візит/);
});

test('картка: чому не прийде нагадування і кнопка тесту', () => {
  assert.deepEqual(reminderReasons({ reminders: [] }), []);
  assert.match(reminderReasons({ reminders: ['auto_off', 'not_tester'] })[1], /немає серед тестувальників/);
  const card = { chats: [{}], tester: null };
  assert.equal(testerAction(card, { role: 'head', testMode: true }).on, true);
  assert.equal(testerAction({ ...card, tester: 'some' }, { role: 'head', testMode: true }).on, true);
  assert.equal(testerAction({ ...card, tester: 'bot' }, { role: 'head', testMode: true }).on, false);
  assert.equal(testerAction({ ...card, tester: 'render' }, { role: 'head', testMode: true }), null);
  assert.equal(testerAction(card, { role: 'admin', testMode: true }), null);
  assert.equal(testerAction(card, { role: 'head', testMode: false }), null);
  assert.equal(testerAction({ ...card, chats: [] }, { role: 'head', testMode: true }), null);
});

test('журнал: що змінено і де', () => {
  assert.equal(describe({ event: 'settings.change', key: 'surveys_enabled', on: true, via: 'bot' }), 'Увімкнено: Анкети після прийому · у боті');
  assert.equal(describe({ event: 'settings.change', key: TEST_MODE, on: false, via: 'panel' }), 'Бот відкрито для всіх пацієнтів');
  assert.equal(describe({ event: 'settings.tester', on: true, target: 'Ліна' }), 'Додано в тестувальники: Ліна');
  const row = { event: 'settings.tester', on: false, patientId: 'p1', patient: 'Іваненко Марія', target: 'Марія' };
  assert.equal(describe(row), 'Прибрано з тестувальників');
  assert.equal(subject(row).name, 'Іваненко Марія');
});

test('демо: лише головний, перепитує, спільне з карткою', async () => {
  const api = createDemoServer({ latency: 0 });
  await assert.rejects(api.settings(), { status: 403, detail: 'head' });
  api.demo.setRole('head');
  assert.equal((await api.settings()).testMode.on, false);
  await api.setFlag('auto_reminders_enabled', false);
  await assert.rejects(api.setFlag('auto_reminders_enabled', true), { status: 409, detail: 'confirm' });
  assert.deepEqual((await api.patient('p2')).reminders, ['auto_off']);

  await api.setFlag(TEST_MODE, true);
  assert.equal(api.getState().testMode, true);
  await api.setFlag('auto_reminders_enabled', true); // у тестовому режимі — без питань
  await assert.rejects(api.setFlag(TEST_MODE, false), { detail: 'confirm' });
  assert.deepEqual((await api.patient('p2')).reminders, ['not_tester']);
  await api.setTester('p2', true);
  const card = await api.patient('p2');
  assert.deepEqual([card.reminders, card.tester], [[], 'bot']);
  const { testers } = await api.settings();
  await api.removeTester(testers.find((t) => t.patients[0]?.id === 'p2').ref);
  assert.equal((await api.patient('p2')).tester, null);
  await assert.rejects(api.removeTester(testers.find((t) => t.source === 'render').ref), { detail: 'render' });
  await assert.rejects(api.setTester('p3', true), { detail: 'not_linked' });
  const log = await api.audit({ kind: 'settings', days: 1 });
  assert.equal(log.rows[0].event, 'settings.tester');
  assert.ok(!JSON.stringify(await api.settings()).includes('tgId'));
});
