import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareOrder, normalizePhone, DELIVERY, PAYMENT } from '../lib/order.js';

const products = [
  { id: 'p_1', code: '1', title: 'Паста', price: 250, inStock: true },
  { id: 'p_2', code: '2', title: 'Щітка', price: 100, inStock: true },
  { id: 'p_3', code: '3', title: 'Флос', price: 80, inStock: false },
];
const body = (extra = {}) => ({
  customer: { firstName: ' Олена ', phone: '097 123 45 67', city: 'Київ', warehouse: '№15' },
  items: [{ id: 'p_1', quantity: 2 }, { id: 'p_2', quantity: 1 }],
  totalPrice: 600,
  deliveryMethod: DELIVERY.NOVA_POSHTA,
  paymentMethod: PAYMENT.PREPAYMENT,
  ...extra,
});

test('ціни й назви беруться з каталогу', () => {
  const r = prepareOrder(body({ items: [{ id: 'p_1', quantity: 2, price: 1, title: 'x' }, { id: 'p_2', quantity: 1 }] }), products);
  assert.equal(r.ok, true);
  assert.equal(r.order.total, 600);
  assert.deepEqual(r.order.items[0], { code: '1', title: 'Паста', price: 250, quantity: 2 });
  assert.equal(r.order.customer.firstName, 'Олена');
  assert.equal(r.order.customer.phone, '+380971234567');
});

test('підмінена або застаріла сума → 409 з актуальними товарами', () => {
  const r = prepareOrder(body({ totalPrice: 1 }), products);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'CART_CHANGED');
  assert.deepEqual(r.body.products.map((p) => p.id), ['p_1', 'p_2']);
});

test('товар закінчився або зник із каталогу → 409 без нього', () => {
  for (const id of ['p_3', 'p_404']) {
    const r = prepareOrder(body({ items: [{ id: 'p_1', quantity: 1 }, { id, quantity: 1 }], totalPrice: 330 }), products);
    assert.equal(r.status, 409);
    assert.deepEqual(r.body.products.map((p) => p.id), ['p_1']);
  }
});

test('некоректна кількість', () => {
  for (const quantity of [0, -1, 1.5, 100, 'abc', undefined]) {
    assert.equal(prepareOrder(body({ items: [{ id: 'p_1', quantity }] }), products).status, 400);
  }
});

test('обовʼязкові поля', () => {
  assert.equal(prepareOrder({}, products).status, 400);
  assert.equal(prepareOrder(body({ items: [] }), products).status, 400);
  assert.equal(prepareOrder(body({ customer: { firstName: 'Олена', phone: '12' } }), products).status, 400);
  assert.equal(prepareOrder(body({ customer: { firstName: 'Олена', phone: '0971234567' } }), products).status, 400);
});

test('оплата в клініці — лише при самовивозі; адреса доставки тоді не потрібна', () => {
  const customer = { firstName: 'Олена', phone: '0971234567' };
  const pickup = prepareOrder(body({ customer, deliveryMethod: DELIVERY.PICKUP, paymentMethod: PAYMENT.AT_CLINIC }), products);
  assert.equal(pickup.order.paymentMethod, PAYMENT.AT_CLINIC);
  const post = prepareOrder(body({ paymentMethod: PAYMENT.AT_CLINIC }), products);
  assert.equal(post.order.paymentMethod, PAYMENT.PREPAYMENT);
});

test('телефон', () => {
  assert.equal(normalizePhone('+380 (97) 123-45-67'), '+380971234567');
  assert.equal(normalizePhone('971234567'), '+380971234567');
  assert.equal(normalizePhone('+48 600 700 800'), '+48 600 700 800');
  assert.equal(normalizePhone('телефон'), '');
});
