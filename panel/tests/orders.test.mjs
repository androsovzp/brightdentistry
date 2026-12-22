import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import { money, periodOf, place, viewOf } from '../src/lib/orders.js';

test('адреса: період і номер замовлення', () => {
  assert.deepEqual(viewOf(['orders']), { period: periodOf('7'), id: null });
  assert.equal(viewOf(['orders', 'all']).period.days, 0);
  assert.equal(viewOf(['orders', '365']).period.days, 7);
  assert.equal(viewOf(['orders', '30', '512']).id, 512);
  assert.equal(viewOf(['orders', '30', 'abc']).id, null);
});

test('гроші й місце отримання', () => {
  assert.equal(money(128400).replace(/\s/g, ' '), '1 284 ₴');
  assert.equal(money(9950), '99,50 ₴');
  assert.equal(money(0), '0 ₴');
  assert.equal(place({ delivery: 'pickup' }), 'Самовивіз із клініки');
  assert.equal(place({ delivery: 'nova_poshta', city: 'Київ', warehouse: 'Відділення № 1' }), 'Нова Пошта: Київ, Відділення № 1');
});

test('демо: період, пошук, отримання, деталі', async () => {
  const api = createDemoServer({ latency: 0 });
  const week = await api.orders({ days: 7 });
  const all = await api.orders({ days: 0 });
  assert.ok(week.total > 0 && week.total < all.total);
  assert.equal(all.ever, all.total);
  assert.equal(all.sum, all.rows.reduce((s, o) => s + o.total, 0));
  assert.ok(all.rows.every((o, k) => k === 0 || all.rows[k - 1].at >= o.at)); // нові зверху
  assert.ok(!('lines' in all.rows[0])); // склад — лише в деталях
  const one = all.rows[3];
  assert.deepEqual((await api.orders({ days: 0, q: one.number.toLowerCase() })).rows.map((o) => o.id), [one.id]);
  const phone = one.phone.replace(/\D/g, '').slice(-4);
  assert.ok((await api.orders({ days: 0, q: phone })).rows.some((o) => o.id === one.id));
  assert.ok((await api.orders({ days: 0, delivery: 'pickup' })).rows.every((o) => o.delivery === 'pickup'));
  const detail = await api.order(one.id);
  assert.equal(detail.lines.reduce((s, l) => s + l.price * l.quantity, 0), detail.total);
  await assert.rejects(api.order(1), (e) => e.detail === 'order');
  api.demo.setEmpty(true);
  assert.equal((await api.orders({ days: 0 })).ever, 0); // як до переходу магазину на нового бота
});
