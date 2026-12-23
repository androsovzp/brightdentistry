import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import { filterRows, REASONS, reasonsFor, summary } from '../src/lib/cancels.js';

const row = (visit, kind = 'cancelled', reason = null, doctor = 'Тестова Ірина Петрівна') => ({ visit, kind, doctor, mark: reason && { reason } });

test('причини в панелі — ті самі, що на сервері', () => {
  const py = readFileSync(new URL('../../backend/app/services/cancels.py', import.meta.url), 'utf8');
  const block = py.slice(py.indexOf('REASONS = {'), py.indexOf('}', py.indexOf('REASONS = {')));
  assert.deepEqual([...block.matchAll(/"(\w+)": "([^"]+)"/g)].map((m) => [m[1], m[2]]), REASONS);
});

test('перенесеному візиту не пропонуємо «Вартість» чи «Обрав іншу клініку», але вказане видно', () => {
  const keys = (r) => reasonsFor(r).map(([k]) => k);
  assert.equal(keys(row('a')).length, REASONS.length);
  assert.deepEqual(keys(row('a', 'moved')), ['illness', 'plans', 'time', 'clinic', 'other']);
  assert.ok(keys(row('a', 'moved', 'price')).includes('price'));
});

test('фільтри: щойно вказана причина не прибирає рядок з-під руки', () => {
  const rows = [row('a'), row('b', 'cancelled', 'plans'), row('c', 'moved'), row('d', 'cancelled', null, 'Умовний Степан Андрійович')];
  const ids = (f, kept) => filterRows(rows, f, kept).map((r) => r.visit);
  assert.deepEqual(ids({}), ['a', 'd']);
  assert.deepEqual(ids({}, new Set(['b'])), ['a', 'b', 'd']);
  assert.deepEqual(ids({ only: false }), ['a', 'b', 'd']);
  assert.deepEqual(ids({ kind: 'moved' }), ['c']);
  assert.deepEqual(ids({ doctor: 'Умовний Степан Андрійович' }), ['d']);
  assert.deepEqual(summary(rows), { cancelled: { total: 3, left: 2 }, moved: { total: 1, left: 1 } });
});

test('демо: причина, лічильник, чужа версія, повернення', async () => {
  const api = createDemoServer({ latency: 1 });
  const { cancelsLeft } = api.getState();
  const { rows } = await api.cancelled(7);
  const free = rows.find((r) => r.kind === 'cancelled' && !r.mark);
  assert.equal(filterRows(rows, {}).length, cancelsLeft);
  const { version } = await api.setReason(free.visit, { reason: 'illness', seen: free.version });
  assert.equal(api.getState().cancelsLeft, cancelsLeft - 1);
  await assert.rejects(api.setReason(free.visit, { reason: 'price', seen: free.version }), (e) => e.detail === 'changed');
  await api.setReason(free.visit, { reason: null, seen: version });
  assert.equal(api.getState().cancelsLeft, cancelsLeft);
  assert.ok((await api.cancelled(30)).rows.length > rows.length);
});
