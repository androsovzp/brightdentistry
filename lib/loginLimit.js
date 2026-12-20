// Slows down password guessing: after several wrong passwords an address waits.
// The counter lives in the memory of one server instance, and Vercel may run several, so this is a brake, not a wall.
// The real protection is a long password; a rate limit rule in Vercel Firewall would cover all instances.

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED = 5000;

const failures = new Map(); // address → { count, until }

export function clientAddress(req) {
  // Vercel sets x-real-ip itself; anywhere else the header is whatever the visitor sends
  const real = process.env.VERCEL ? req.headers['x-real-ip'] : null;
  return real || req.socket?.remoteAddress || 'unknown';
}

// Counts the try before the password is checked, so many tries at the same moment do not slip through
export function startAttempt(address, now = Date.now()) {
  let entry = failures.get(address);
  if (!entry || entry.until <= now) {
    if (failures.size >= MAX_TRACKED) {
      for (const [key, value] of failures) if (value.until <= now) failures.delete(key);
      if (failures.size >= MAX_TRACKED) failures.delete(failures.keys().next().value);
    }
    entry = { count: 0, until: now + WINDOW_MS };
    failures.set(address, entry);
  }
  if (entry.count >= MAX_FAILURES) return { allowed: false, retryAfter: Math.ceil((entry.until - now) / 1000) };
  entry.count += 1;
  return { allowed: true };
}

export function clearAttempts(address) {
  failures.delete(address);
}
