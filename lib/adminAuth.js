import crypto from 'crypto';

const COOKIE = 'bright_admin_session';
const SESSION_SECONDS = 60 * 60 * 24 * 7;

// Without ADMIN_PASSWORD there is no way in: a default password in a public repo is no password
export function isAdminConfigured() {
  return Boolean(process.env.ADMIN_PASSWORD);
}

// The cookie is signed with a key derived slowly from the password, so a stolen cookie does not help to guess it.
// Changing the password ends every session.
let cachedKey = { password: null, key: null };
function signingKey() {
  const password = process.env.ADMIN_PASSWORD;
  if (cachedKey.password !== password) {
    cachedKey = { password, key: crypto.scryptSync(password, 'bright_admin_session_v2', 32) };
  }
  return cachedKey.key;
}

const sign = (payload) => crypto.createHmac('sha256', signingKey()).update(payload).digest('hex');

// Compares digests: equal length, and the time does not depend on where the strings differ
function sameSecret(a, b) {
  const digest = (value) => crypto.createHash('sha256').update(String(value)).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

export function checkPassword(password) {
  return isAdminConfigured() && typeof password === 'string' && sameSecret(password, process.env.ADMIN_PASSWORD);
}

export function createAdminToken(now = Date.now()) {
  const payload = `${Math.floor(now / 1000) + SESSION_SECONDS}.${crypto.randomBytes(16).toString('hex')}`;
  return `${payload}.${sign(payload)}`;
}

export function sessionCookie(token) {
  const secure = process.env.NODE_ENV === 'production' && process.env.VERCEL ? '; Secure' : '';
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_SECONDS : 0}${secure}`;
}

function readCookie(header, name) {
  for (const part of (header || '').split(';')) {
    const [key, ...rest] = part.split('=');
    if (key.trim() === name) return rest.join('=').trim();
  }
  return '';
}

export function verifyAdminAuth(req, now = Date.now()) {
  if (!isAdminConfigured()) return false;
  const [expires, nonce, signature, ...extra] = readCookie(req.headers?.cookie, COOKIE).split('.');
  if (!expires || !nonce || !signature || extra.length > 0) return false;
  return sameSecret(signature, sign(`${expires}.${nonce}`)) && Number(expires) * 1000 > now;
}
