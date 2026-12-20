import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { beforeEach, test } from 'node:test';
import { checkPassword, createAdminToken, sessionCookie, verifyAdminAuth } from '../lib/adminAuth.js';
import { clearAttempts, startAttempt } from '../lib/loginLimit.js';
import { decodeImage, safeNamePart } from '../lib/uploadImage.js';

const DAY = 24 * 60 * 60 * 1000;
const withCookie = (value) => ({ headers: { cookie: `other=%E0%A4%A; bright_admin_session=${value}` } });

beforeEach(() => {
  process.env.ADMIN_PASSWORD = 'correct horse battery staple';
});

test('без ADMIN_PASSWORD не пускає нікого, зокрема зі старим стандартним паролем', () => {
  const token = createAdminToken();
  delete process.env.ADMIN_PASSWORD;
  for (const password of ['bright2026', '', undefined]) assert.equal(checkPassword(password), false);
  assert.equal(verifyAdminAuth(withCookie(token)), false);
});

test('пароль порівнюємо точно, а не-рядок відхиляємо', () => {
  assert.equal(checkPassword('correct horse battery staple'), true);
  for (const wrong of ['Correct horse battery staple', '', null, ['correct horse battery staple'], {}]) {
    assert.equal(checkPassword(wrong), false);
  }
});

test('сесія діє сім днів і щоразу інша', () => {
  const token = createAdminToken();
  assert.notEqual(token, createAdminToken());
  assert.equal(verifyAdminAuth(withCookie(token)), true);
  assert.equal(verifyAdminAuth(withCookie(token), Date.now() + 6.9 * DAY), true);
  assert.equal(verifyAdminAuth(withCookie(token), Date.now() + 7.1 * DAY), false);
});

test('підроблену, подовжену, стару й чужу сесію відхиляємо', () => {
  const token = createAdminToken();
  const [expires, nonce, signature] = token.split('.');
  const oldFormat = createHmac('sha256', process.env.ADMIN_PASSWORD).update('bright_admin_session_salt_2026').digest('hex');
  for (const bad of ['', 'x', oldFormat, `${Number(expires) + 999}.${nonce}.${signature}`, `${expires}.${nonce}.`, `${token}.x`]) {
    assert.equal(verifyAdminAuth(withCookie(bad)), false, bad);
  }
  assert.equal(verifyAdminAuth({ headers: {} }), false);
  process.env.ADMIN_PASSWORD = 'new password';
  assert.equal(verifyAdminAuth(withCookie(token)), false);
});

test('cookie недоступна скриптам і стирається після виходу', () => {
  assert.match(sessionCookie('t'), /HttpOnly; SameSite=Lax; Max-Age=604800/);
  assert.match(sessionCookie(''), /Max-Age=0/);
});

test('після п’яти невдалих спроб адреса чекає, інші — ні', () => {
  const now = Date.now();
  for (let i = 0; i < 5; i++) assert.equal(startAttempt('1.1.1.1', now).allowed, true);
  const blocked = startAttempt('1.1.1.1', now);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfter, 900);
  assert.equal(startAttempt('2.2.2.2', now).allowed, true);
  assert.equal(startAttempt('1.1.1.1', now + 16 * 60 * 1000).allowed, true);
  clearAttempts('1.1.1.1');
});

test('код товару не виводить файл за межі папки з фото', () => {
  for (const code of ['x/../../../../pages/api/x.js?', '..\\..\\x', '%2e%2e%2f', 'a b', 'АБ-12']) {
    assert.match(safeNamePart(code, 'fallback'), /^[A-Za-z0-9_-]+$/);
  }
  assert.equal(safeNamePart('000076', 'f'), '000076');
  assert.equal(safeNamePart('1760000000000_0', 'f'), '1760000000000_0');
  for (const empty of [undefined, null, '', '../..', 'Код']) assert.equal(safeNamePart(empty, 123), '123');
});

test('приймаємо лише справжні зображення', () => {
  const data = (bytes, type = 'webp') => `data:image/${type};base64,${Buffer.from(bytes).toString('base64')}`;
  assert.ok(decodeImage(data('RIFF0000WEBPVP8 ')));
  assert.ok(decodeImage(data([0xff, 0xd8, 0xff, 0xe0], 'jpeg')));
  assert.ok(decodeImage(data([0x89, 0x50, 0x4e, 0x47], 'png')));
  for (const bad of [data('<svg onload=alert(1)>', 'svg+xml'), data('<script>'), '', undefined, {}]) {
    assert.equal(decodeImage(bad), null);
  }
});
