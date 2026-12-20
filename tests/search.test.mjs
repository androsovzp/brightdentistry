import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { searchIn } from '../lib/search.js';
import { formatPrice, countProducts, formatLocalPhone } from '../lib/format.js';

const products = JSON.parse(fs.readFileSync(new URL('../public/data/products.json', import.meta.url)));
const find = (q) => searchIn(products, q);

test('бренд українською', () => {
  assert.ok(find('курапрокс').length > 0);
  assert.deepEqual(find('курапрокс').map((p) => p.id), find('curaprox').map((p) => p.id));
});

test('код — з нулями на початку чи без; точний збіг перший', () => {
  for (const product of products.filter((p) => /[1-9]/.test(p.code))) {
    const bare = product.code.replace(/^0+/, '');
    assert.ok(find(product.code).includes(product), product.code);
    assert.equal(find(bare)[0].code.replace(/^0+/, ''), bare);
  }
});

test('збіги в назві — перед збігами в описі; порожній запит — увесь каталог', () => {
  const titles = find('флос').map((p) => p.title.toLowerCase().includes('флос'));
  assert.equal(titles.lastIndexOf(true) < titles.indexOf(false) || !titles.includes(false), true);
  assert.equal(find('  ').length, products.length);
  assert.deepEqual(find('йцукенг'), []);
});

test('ціни й числівники', () => {
  assert.equal(formatPrice(3200), '3\u00A0200\u00A0грн');
  assert.equal(formatPrice(99.5), '99,50\u00A0грн');
  assert.deepEqual([1, 2, 5, 11, 21, 93].map((n) => countProducts(n).split('\u00A0')[1]),
    ['товар', 'товари', 'товарів', 'товарів', 'товар', 'товари']);
});

test('телефон після «+380»: набір, вставка й автозаповнення', () => {
  for (const input of ['0971234567', '+380971234567', '380 97 123-45-67', '97 123 45 67']) {
    assert.equal(formatLocalPhone(input), '97 123 45 67', input);
  }
  assert.equal(formatLocalPhone('09'), '9');
  assert.equal(formatLocalPhone('382123456'), '38 212 34 56'); // Хмельницький, не код країни
  assert.equal(formatLocalPhone(''), '');
});
