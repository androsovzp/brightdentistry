import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import { check, diffWords, grouped, parse, readable, serialize } from '../src/lib/texts.js';

const REMINDER = '🩷 <b>Нагадуємо про візит</b>\n\n📅 {date}\n🕐 {time}\n👩‍⚕️ {doctor}\n\nБудь ласка, підтвердіть візит:';
const vars = ['date', 'time', 'doctor'];

test('розмітка Telegram переживає розбір і збирання без змін', () => {
  for (const value of [
    REMINDER,
    'Оберіть лікаря — <i>допоможемо обрати</i>.',
    'Ціни &amp; послуги: &lt;5 хв&gt;',
    '<b>Жирний <i>і курсив</i></b> та <a href="https://bright.example/?a=1&amp;b=2">посилання</a>',
    '<tg-spoiler>секрет</tg-spoiler> і <u>підкреслено</u>',
  ]) assert.equal(serialize(parse(value, { vars })), value);
});

test('підстановки стають окремими шматками, невідомі лишаються текстом', () => {
  const parts = parse('Візит {date} о {hour}', { vars });
  assert.deepEqual(parts.map((p) => p.var || p.text), ['Візит ', 'date', ' о {hour}']);
  assert.equal(serialize(parts), 'Візит {date} о {hour}');
});

test('однакове форматування не розривається, перехресне вкладається правильно', () => {
  const parts = [{ text: 'Ам', marks: { b: true } }, { text: 'бу', marks: { b: true } }, { text: 'ла', marks: { b: true, i: true } }];
  assert.equal(serialize(parts), '<b>Амбу<i>ла</i></b>');
  assert.equal(serialize([{ text: 'а', marks: { i: true } }, { text: 'б', marks: { i: true, b: true } }, { text: 'в', marks: { b: true } }]),
    '<i>а<b>б</b></i><b>в</b>');
  assert.equal(serialize(parse('✅ <b>{name}</b>.', { vars: ['name'] })), '✅ <b>{name}</b>.'); // підстановка лишається жирною
  assert.equal(serialize([{ text: 'a < b & c', marks: {} }]), 'a &lt; b &amp; c');
});

test('звичайний текст і кнопки не розбираються як розмітка', () => {
  const value = 'Bright <Bot> & Co';
  assert.equal(serialize(parse(value, { html: false }), { html: false }), value);
  assert.equal(readable('<b>Меню</b>\nОберіть'), 'Меню\nОберіть');
});

const item = (over) => ({ kind: 'html', limit: 3500, placeholders: [], ...over });
const reminder = item({ placeholders: [{ name: 'date', label: 'дата' }, { name: 'time', label: 'час' }, { name: 'doctor', label: 'лікар' }] });

test('перевірка — ті самі правила, що й у боті', () => {
  assert.equal(check(item(), '   ').error, 'Текст порожній');
  assert.match(check(item({ kind: 'button', limit: 40 }), 'x'.repeat(41)).error, /можна до 40/);
  assert.match(check(item({ kind: 'button', limit: 40 }), 'Запис\nна прийом').error, /один рядок/);
  assert.match(check(reminder, 'Візит {date} о {time}, лікар {doctr}').error, /\{doctr\}.*Можливо, \{doctor\}/);
  assert.match(check(reminder, 'Візит {date о {time} {doctor}').error, /кожна дужка/);
  assert.match(check(reminder, 'Візит {date}').warning, /час \{time\}, лікар \{doctor\}/);
  assert.deepEqual(check(reminder, REMINDER), {});
  assert.deepEqual(check(item(), 'Без {дужок} теж можна, якщо підстановок немає'), {});
});

test('порівняння за словами', () => {
  assert.deepEqual(diffWords('Чекаємо на вас', 'Чекаємо на вас'), [{ type: 'same', text: 'Чекаємо на вас' }]);
  assert.deepEqual(diffWords('Чекаємо на вас', 'Чекаємо вас завтра'), [
    { type: 'same', text: 'Чекаємо' }, { type: 'del', text: ' на' }, { type: 'same', text: ' вас' }, { type: 'add', text: ' завтра' },
  ]);
  const d = diffWords('Будь ласка, підтвердіть візит', 'Підтвердіть, будь ласка, візит кнопкою');
  const words = (t) => t.split(/\s+/).filter(Boolean);
  // «Було» складається з незмінного й прибраного, «стало» — з незмінного й доданого
  assert.deepEqual(words(d.filter((x) => x.type !== 'add').map((x) => x.text).join(' ')), words('Будь ласка, підтвердіть візит'));
  assert.equal(d.filter((x) => x.type !== 'del').map((x) => x.text).join(''), 'Підтвердіть, будь ласка, візит кнопкою');
});

test('демо: список, збереження, колега, повернення стандартного', async () => {
  const api = createDemoServer({ latency: 0 });
  api.demo.setRole('head');
  const data = await api.texts();
  assert.ok(grouped(data).length >= 6);
  assert.ok(grouped(data, 'нагадуємо').every((g) => g.items.every((t) => /нагад/i.test(t.label + t.value))));
  const greeting = data.texts.find((t) => t.key === 'GREETING');
  const { text } = await api.saveText('GREETING', 'Вітаємо у Bright', greeting.value);
  assert.equal(text.changed, true);
  await assert.rejects(api.saveText('GREETING', 'Інший', greeting.value), (e) => e.detail === 'edited');
  const back = await api.resetText('GREETING', 'Вітаємо у Bright');
  assert.equal(back.text.value, greeting.standard);
  await assert.rejects(api.saveText('BTN_BOOK', 'x'.repeat(41), (await api.texts()).texts.find((t) => t.key === 'BTN_BOOK').value),
    (e) => e.status === 422);
});
