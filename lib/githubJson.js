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

const GITHUB_HEADERS = (token) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github.v3+json',
  'Cache-Control': 'no-cache, no-store, must-revalidate',
  Pragma: 'no-cache',
});

function repoName() {
  return process.env.GITHUB_REPOSITORY || 'androsovzp/brightdentistry';
}

function readLocal(store) {
  const paths = [store.repoPath, ...(store.mirrorPaths || [])];
  for (const p of paths) {
    try {
      return JSON.parse(fs.readFileSync(path.join(process.cwd(), p), 'utf8'));
    } catch (err) {
      console.error(`⚠️ [${store.label}] Error reading local ${p}:`, err.message);
    }
  }
  return [];
}

function writeLocal(store, data) {
  const jsonStr = JSON.stringify(data, null, 2);
  (store.mirrorPaths || []).forEach((p) => {
    try {
      fs.writeFileSync(path.join(process.cwd(), p), jsonStr, 'utf8');
    } catch (e) {
      // Read-only on Vercel
    }
  });
  try {
    fs.writeFileSync(path.join(process.cwd(), store.repoPath), jsonStr, 'utf8');
    return true;
  } catch (e) {
    // Read-only on Vercel
    return false;
  }
}

// Latest data straight from GitHub (the deployed copy may be a few minutes behind)
export async function readJsonStore(store) {
  const token = process.env.GITHUB_TOKEN;

  if (token) {
    try {
      const url = `https://api.github.com/repos/${repoName()}/contents/${store.repoPath}?ref=main&t=${Date.now()}`;
      const res = await fetch(url, { headers: GITHUB_HEADERS(token), cache: 'no-store' });

      if (res.ok) {
        const fileData = await res.json();
        if (fileData && fileData.content) {
          const parsed = JSON.parse(Buffer.from(fileData.content, 'base64').toString('utf8'));
          if (Array.isArray(parsed) && (parsed.length > 0 || store.allowEmpty)) {
            return { data: parsed, sha: fileData.sha, source: 'github-live' };
          }
        }
      } else {
        console.warn(`⚠️ [${store.label}] GitHub fetch returned ${res.status}:`, await res.text());
      }
    } catch (e) {
      console.warn(`⚠️ [${store.label}] Failed to fetch live data from GitHub, using local fallback:`, e.message);
    }
  }

  return { data: readLocal(store), sha: null, source: 'local-fs' };
}

async function commitToGitHub(store, data, currentSha, retries = 3) {
  const token = process.env.GITHUB_TOKEN;
  const repo = repoName();
  if (!token) {
    console.warn(`⚠️ [${store.label}] GITHUB_TOKEN is not configured. Changes saved only locally.`);
    return { success: false, reason: 'GITHUB_TOKEN not configured' };
  }

  const content = Buffer.from(JSON.stringify(data, null, 2)).toString('base64');

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      let sha = attempt === 1 ? currentSha : null;

      if (!sha) {
        const getUrl = `https://api.github.com/repos/${repo}/contents/${store.repoPath}?ref=main&t=${Date.now()}`;
        const getRes = await fetch(getUrl, { headers: GITHUB_HEADERS(token), cache: 'no-store' });
        if (getRes.ok) {
          const fileData = await getRes.json();
          sha = fileData.sha;
        }
      }

      const payload = { message: store.commitMessage, content };
      if (sha) {
        payload.sha = sha;
      }

      const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${store.repoPath}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github.v3+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const putData = await putRes.json();

      if (putRes.ok) {
        console.log(`✅ [${store.label}] GitHub commit success on attempt ${attempt} (Status: ${putRes.status})`);
        return { success: true, status: putRes.status, attempt };
      }

      // Handle 409 Conflict (stale SHA) with auto-retry
      if (putRes.status === 409 && attempt < retries) {
        console.warn(`⚠️ [${store.label}] 409 Conflict on attempt ${attempt}. Fetching fresh SHA and retrying...`);
        await new Promise((r) => setTimeout(r, 300 * attempt));
        continue;
      }

      console.error(`❌ [${store.label}] GitHub commit returned error ${putRes.status}:`, putData);
      return { success: false, status: putRes.status, error: putData.message };
    } catch (err) {
      console.error(`❌ [${store.label}] GitHub commit exception on attempt ${attempt}:`, err.message);
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 300 * attempt));
      } else {
        return { success: false, error: err.message };
      }
    }
  }

  return { success: false, reason: 'Max retries exceeded' };
}

// Saves locally and to GitHub. On Vercel only a successful GitHub commit means the change persisted.
export async function persistJsonStore(store, data, sha) {
  const localSaved = writeLocal(store, data);
  const github = await commitToGitHub(store, data, sha);
  const persisted = process.env.VERCEL ? github.success : github.success || localSaved;
  return { persisted, localSaved, github };
}

export function persistErrorMessage(github) {
  const reason = github.error || github.reason || `HTTP ${github.status || '?'}`;
  return `Зміни НЕ збережено: не вдалося записати дані в GitHub (${reason}). Перевірте GITHUB_TOKEN у налаштуваннях Vercel.`;
}
