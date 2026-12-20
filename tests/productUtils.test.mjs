import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyDiscount, getDiscountLabel, getDiscountPercent, isOnSale, productHref } from '../lib/productUtils.js';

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

test('у кожного товару своя адреса', () => {
  const products = JSON.parse(fs.readFileSync(new URL('../public/data/products.json', import.meta.url)));
  assert.equal(productHref({ code: '000076' }), '/product/000076');
  assert.equal(new Set(products.map(productHref)).size, products.length);
});
