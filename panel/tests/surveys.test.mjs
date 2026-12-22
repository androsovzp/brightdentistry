import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import { csatPct, isLow, npsScore, pageCount, PAGE_SIZE, scoreTone, summarize, viewOf } from '../src/lib/surveys.js';

const s = (csat, nps, extra = {}) => ({ csat, nps, csatComment: null, npsComment: null, ...extra });

test('адреса: період або загальні відгуки', () => {
  assert.deepEqual([viewOf(['surveys']).tab, viewOf(['surveys']).period.days], ['surveys', 30]);
  assert.equal(viewOf(['surveys', 'all']).period.days, 0);
  assert.equal(viewOf(['surveys', 'feedback']).tab, 'feedback');
});

test('формули як у боті: CSAT — частка 4–5, NPS — 9–10 мінус 0–6', () => {
  assert.equal(csatPct([5, 4, 2]), 66.7);
  assert.equal(csatPct([]), null);
  assert.equal(npsScore([10, 9, 3, 8]), 25);
  assert.equal(npsScore([0, 6]), -100);
  assert.deepEqual(summarize([s(5, 10), s(4, 9), s(2, 3), s(null, null)]), { n: 4, csat: 66.7, csatAvg: 3.67, nps: 33.3 });
});

test('низька оцінка і тон', () => {
  assert.equal(isLow(s(3, 10)), true);
  assert.equal(isLow(s(4, 6)), true);
  assert.equal(isLow(s(4, 7)), false);
  assert.equal(isLow(s(null, null)), false);
  assert.deepEqual([scoreTone('csat', 3), scoreTone('csat', 4), scoreTone('nps', 6), scoreTone('nps', 8), scoreTone('nps', 9), scoreTone('nps', null)],
    ['low', 'high', 'low', 'mid', 'high', 'none']);
  assert.equal(pageCount(PAGE_SIZE + 1), 2);
});

test('демо: числа, фільтри лише для списку, ті самі відмови, що й сервер', async () => {
  const api = createDemoServer({ latency: 0 });
  const all = await api.surveys({ days: 0 });
  const month = await api.surveys({ days: 30 });
  assert.ok(month.summary.n < all.summary.n);
  assert.ok(month.summary.n <= month.summary.invited);
  assert.equal(all.byDoctor.reduce((a, d) => a + d.n, 0), all.summary.n);
  assert.ok(all.rows.every((r, i, rows) => i === 0 || rows[i - 1].answeredAt >= r.answeredAt));

  const low = await api.surveys({ days: 0, only: 'low' });
  assert.equal(low.total, all.summary.low);
  assert.equal(low.summary.n, all.summary.n); // фільтр списку не змінює числа
  assert.ok(low.rows.every((r) => r.low));
  assert.ok((await api.surveys({ days: 0, only: 'comments' })).rows.every((r) => r.csatComment || r.npsComment));

  const doctor = all.doctors[0];
  const one = await api.surveys({ days: 0, doctor });
  assert.equal(one.summary.n, all.byDoctor.find((d) => d.name === doctor).n);
  assert.ok(one.rows.every((r) => r.doctor === doctor));
  assert.ok(one.rows.every((r) => r.patient && r.patientId));

  await assert.rejects(api.surveys({ days: 365 }), { status: 400, detail: 'period' });
  const fb = await api.feedback();
  assert.equal(fb.total, fb.rows.length);
  assert.ok(fb.rows.some((f) => f.patients.length === 2));
});
