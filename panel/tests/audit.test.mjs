import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoServer } from '../src/api/demo.js';
import { describe, periodOf, stamp, subject } from '../src/lib/audit.js';

test('період з адреси: відомі ключі, інакше 7 днів', () => {
  assert.equal(periodOf('1').days, 1);
  assert.equal(periodOf('90').days, 90);
  assert.equal(periodOf(undefined).days, 7);
  assert.equal(periodOf('365').days, 7);
});

test('запис словами, без роду', () => {
  assert.equal(describe({ event: 'login', device: 'Chrome · Windows' }), 'Вхід · Chrome · Windows');
  assert.equal(describe({ event: 'logout' }), 'Вихід');
  assert.equal(describe({ event: 'revoke', target: 'Ганна Тестова' }), 'Завершено сеанс: Ганна Тестова');
  assert.equal(describe({ event: 'view', section: 'patients' }), 'Відкрито розділ «Пацієнти»');
  assert.equal(describe({ event: 'patient', action: 'link', request: 7 }), 'Підключено картку за запитом №7');
  assert.equal(describe({ event: 'patient', action: 'note' }), 'Додано нотатку');
  assert.equal(describe({ event: 'patient', action: 'reject', request: 6 }), 'Закрито запит №6 на прив’язку: картку не знайдено');
});

test('про кого запис', () => {
  assert.deepEqual(subject({ event: 'patient', action: 'open', patientId: 'p1', patient: 'Іваненко Марія' }), { kind: 'card', id: 'p1', name: 'Іваненко Марія' });
  assert.equal(subject({ event: 'patient', action: 'open', tgOnly: true }).kind, 'tg');
  assert.equal(subject({ event: 'patient', action: 'note', patientId: null }).kind, 'gone');
  assert.equal(subject({ event: 'patient', action: 'reject', patientId: null }), null);
  assert.equal(subject({ event: 'login' }), null);
});

test('час запису', () => {
  const now = Date.parse('2026-12-22T14:00:00Z');
  assert.equal(stamp(now - 60_000, now), '15:59');
  assert.equal(stamp(now - 86_400_000, now), 'вчора, 16:00');
  assert.equal(stamp(now - 5 * 86_400_000, now), '17 груд., 16:00');
});

test('демо: лише головний, фільтри, завершити чужий сеанс', async () => {
  const api = createDemoServer({ latency: 0 });
  await assert.rejects(api.audit(), { status: 403, detail: 'head' });
  api.demo.setRole('head');
  const week = await api.audit({ days: 7 });
  assert.ok(week.total < (await api.audit({ days: 90 })).total);
  assert.ok((await api.audit({ days: 7, kind: 'patients' })).rows.every((r) => r.event === 'patient'));
  assert.ok((await api.audit({ days: 7, staff: 2 })).rows.every((r) => r.staffId === 2));
  await assert.rejects(api.audit({ days: 365 }), { status: 400, detail: 'period' });

  const mine = week.sessions.find((s) => s.mine);
  const theirs = week.sessions.find((s) => !s.mine);
  await assert.rejects(api.endSession(mine.id), { status: 409, detail: 'own' });
  await api.endSession(theirs.id);
  const after = await api.audit({ days: 7 });
  assert.ok(!after.sessions.some((s) => s.id === theirs.id));
  assert.equal(after.rows[0].event, 'revoke');
  await assert.rejects(api.endSession(theirs.id), { status: 409, detail: 'ended' });
});
