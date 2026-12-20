import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

// JSON data files (catalog, banner) live in the repo. On Vercel the filesystem is
// read-only, so changes are committed to GitHub, which triggers a redeploy.
//
// A store describes one file:
//   repoPath      — path inside the repo, e.g. 'public/data/products.json'
//   mirrorPaths   — extra local copies kept in sync (optional)
//   label         — used in logs
//   commitMessage — GitHub commit message
//   allowEmpty    — an empty array is a valid state (otherwise treated as a broken read)
//
// A version is the git blob sha of the file. GitHub refuses a write whose sha is not the
// current one, and that is what keeps two admins from erasing each other's changes.

const ATTEMPTS = 4;

export class StoreError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function sendStoreError(res, err) {
  if (!(err instanceof StoreError)) throw err;
  return res.status(err.status).json({ message: err.message });
}

const pause = (attempt) => new Promise((r) => setTimeout(r, 300 * attempt));
const serialize = (data) => JSON.stringify(data, null, 2);

function versionOf(text) {
  const body = Buffer.from(text, 'utf8');
  return crypto.createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
}

function contentsUrl(store) {
  const repo = process.env.GITHUB_REPOSITORY || 'androsovzp/brightdentistry';
  return `https://api.github.com/repos/${repo}/contents/${store.repoPath}`;
}

const headers = () => ({
  Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
  Accept: 'application/vnd.github.v3+json',
  'Cache-Control': 'no-cache, no-store, must-revalidate',
  Pragma: 'no-cache',
});

function isValid(store, data) {
  return Array.isArray(data) && (data.length > 0 || Boolean(store.allowEmpty));
}

function readLocal(store) {
  for (const p of [store.repoPath, ...(store.mirrorPaths || [])]) {
    try {
      const text = fs.readFileSync(path.join(process.cwd(), p), 'utf8');
      return { data: JSON.parse(text), version: versionOf(text) };
    } catch (err) {
      console.error(`⚠️ [${store.label}] Error reading local ${p}:`, err.message);
    }
  }
  return { data: [], version: null };
}

function writeLocal(store, data) {
  let saved = false;
  for (const p of [...(store.mirrorPaths || []), store.repoPath]) {
    try {
      fs.writeFileSync(path.join(process.cwd(), p), serialize(data), 'utf8');
      saved = true;
    } catch (e) {
      saved = false; // Read-only on Vercel
    }
  }
  return saved;
}

// The current file on GitHub, or an exception: nothing here falls back to an older copy
async function readGitHub(store) {
  const res = await fetch(`${contentsUrl(store)}?ref=main&t=${Date.now()}`, { headers: headers(), cache: 'no-store' });
  if (!res.ok) throw new Error(`GitHub read returned ${res.status}`);
  const file = await res.json();
  const data = JSON.parse(Buffer.from(file.content || '', 'base64').toString('utf8'));
  if (!isValid(store, data)) throw new Error('GitHub returned an unexpected file');
  return { data, version: file.sha };
}

// For showing data. The deployed copy may be a few minutes behind, so it has no version: it must not be saved back
export async function readJsonStore(store) {
  if (!process.env.GITHUB_TOKEN) return { ...readLocal(store), source: 'local-fs' };
  try {
    return { ...(await readGitHub(store)), source: 'github-live' };
  } catch (e) {
    console.warn(`⚠️ [${store.label}] Live data unavailable, showing the deployed copy:`, e.message);
    return { data: readLocal(store).data, version: null, source: 'local-fs' };
  }
}

const notSaved = (reason) => new StoreError(502, `Зміни НЕ збережено: ${reason}`);

// 'ok' | 'conflict' | 'unknown' (no answer: the commit may have gone through)
async function putGitHub(store, text, version) {
  let res;
  try {
    res = await fetch(contentsUrl(store), {
      method: 'PUT',
      headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: store.commitMessage, content: Buffer.from(text).toString('base64'), sha: version }),
    });
  } catch (e) {
    console.warn(`⚠️ [${store.label}] No answer to the commit:`, e.message);
    return 'unknown';
  }
  if (res.ok) return 'ok';
  if (res.status === 409) return 'conflict';
  if (res.status >= 500) return 'unknown';
  const { message } = await res.json().catch(() => ({}));
  console.error(`❌ [${store.label}] GitHub commit returned ${res.status}:`, message);
  throw notSaved(`GitHub відповів ${res.status}${message ? ` (${message})` : ''}. Перевірте GITHUB_TOKEN у налаштуваннях Vercel.`);
}

/**
 * Applies a change to the live data and saves it.
 *
 * mutate(data) returns the new list, or throws StoreError to refuse. It can run several times: when another
 * admin saves first, the change is applied again on top of theirs.
 * expectedVersion — for pages that send the whole list: save only if nobody changed it since it was loaded.
 */
export async function updateJsonStore(store, mutate, { expectedVersion } = {}) {
  const whole = expectedVersion !== undefined;
  const changed = () =>
    new StoreError(409, 'Не збережено: список уже змінив хтось інший або його не вдалося завантажити. Оновіть сторінку й повторіть зміни.');
  if (whole && !expectedVersion) throw changed();

  if (!process.env.GITHUB_TOKEN) {
    if (process.env.VERCEL) throw notSaved('не задано GITHUB_TOKEN у налаштуваннях Vercel.');
    const live = readLocal(store);
    if (whole && expectedVersion !== live.version) throw changed();
    const next = mutate(live.data);
    if (!writeLocal(store, next)) throw notSaved('не вдалося записати файл.');
    return { data: next, version: versionOf(serialize(next)) };
  }

  let unanswered = null; // a commit that may have gone through
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await pause(attempt - 1);

    let live;
    try {
      live = await readGitHub(store);
    } catch (e) {
      console.warn(`⚠️ [${store.label}] Read before saving failed (attempt ${attempt}):`, e.message);
      continue;
    }
    if (unanswered && live.version === unanswered.version) return unanswered;
    if (whole && live.version !== expectedVersion) throw changed();

    const data = mutate(live.data);
    const text = serialize(data);
    const sent = { data, version: versionOf(text) };
    const result = await putGitHub(store, text, live.version);
    if (result === 'ok') {
      if (!process.env.VERCEL) writeLocal(store, data);
      return sent;
    }
    if (result === 'unknown') unanswered = sent;
  }
  throw notSaved('GitHub зараз не відповідає. Спробуйте ще раз за хвилину.');
}
