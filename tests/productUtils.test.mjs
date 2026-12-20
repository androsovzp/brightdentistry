import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDiscount, getDiscountLabel, getDiscountPercent, isOnSale } from '../lib/productUtils.js';

test('знижка у відсотках і гривнях', () => {
  assert.equal(applyDiscount(250, 'percent', 20), 200);
  assert.equal(applyDiscount(250, 'amount', 50), 200);
  assert.equal(applyDiscount(250, 'none', 50), 250);
});

test('бейдж показує знижку так, як обрала власниця', () => {
  assert.equal(getDiscountLabel({ price: 200, oldPrice: 250 }), '−20%');
  assert.equal(getDiscountLabel({ price: 200, oldPrice: 250, discountType: 'amount' }), '−50 грн');
  assert.equal(getDiscountLabel({ price: 200 }), '');
});

test('знижка є лише тоді, коли стара ціна вища', () => {
  assert.equal(isOnSale({ price: 200, oldPrice: 200 }), false);
  assert.equal(isOnSale({ price: 200, oldPrice: 150 }), false);
  assert.equal(getDiscountPercent({ price: 999, oldPrice: 1000 }), 1);
});
