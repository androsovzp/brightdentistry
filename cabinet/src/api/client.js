// Запити до бекенда. Адреса та сама, що й у кабінету: /api/cabinet/ передає Render, nginx (у Docker) або Vite (npm run dev).
export class ApiError extends Error {
  constructor(status, code) {
    super(code || `http ${status}`);
    this.status = status; // 0 — немає зв'язку
    this.code = code || '';
  }
}

async function request(path, init) {
  let res;
  try {
    res = await fetch(`/api/cabinet${path}`, { cache: 'no-store', ...init });
  } catch {
    throw new ApiError(0, 'net');
  }
  if (res.ok || res.status === 304) return res;
  const { detail } = await res.json().catch(() => ({}));
  // 502, 504 — сервер перезапускається. 503 із поясненням — не відповідає розклад клініки
  if (res.status >= 502 && typeof detail !== 'string') throw new ApiError(0, 'net');
  throw new ApiError(res.status, typeof detail === 'string' ? detail : '');
}

const send = async (path, body = {}) => (await request(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cabinet': '1' }, body: JSON.stringify(body),
})).json();

export const auth = {
  session: async () => (await request('/session')).json(),
  login: (body) => send('/login', body),
  logout: () => send('/logout'),
};

// Ті самі методи має демо (api/demo.js). onAuthLost — сеанс завершився, дані з екрана треба прибрати.
export function createClient({ onAuthLost = () => {} } = {}) {
  const known = new Map(); // адреса → { etag, data }: незмінна відповідь повертає той самий об'єкт
  const guard = async (work) => {
    try { return await work; } catch (e) {
      if (e.status === 401) onAuthLost();
      throw e;
    }
  };
  const get = (path) => guard(request(path).then((r) => r.json()));
  const post = (path, body) => guard(send(path, body));
  const cached = (path) => guard((async () => {
    const old = known.get(path);
    const res = await request(path, { headers: old ? { 'If-None-Match': old.etag } : {} });
    if (res.status === 304 && old) return old.data;
    const data = await res.json();
    known.set(path, { etag: res.headers.get('ETag') || '', data });
    return data;
  })());

  return {
    overview: () => cached('/overview'),
    view: (section) => { post('/view', { section }).catch(() => {}); },
    past: (card, before) => get(`/cards/${card}/past${before ? `?before=${before}` : ''}`),
    confirm: (visit) => post(`/visits/${encodeURIComponent(visit.id)}/confirm`, { seen: visit.seen }),
    ask: (visit, body) => post(`/visits/${encodeURIComponent(visit.id)}/request`, { seen: visit.seen, ...body }),
    calendarUrl: (visit) => `/api/cabinet/visits/${encodeURIComponent(visit.id)}/calendar.ics`,
    doctors: () => get('/doctors'),
    book: (body) => post('/booking', body),
    profile: () => get('/profile'),
    consent: (kind, on) => post('/consents', { kind, on }),
    detach: (card) => post(`/cards/${card}/detach`),
    link: () => post('/link'),
    askTeam: (body) => post('/asks', body),
    endSession: (id) => post(`/sessions/${id}/end`),
    messages: () => cached('/messages'),
    older: (before) => get(`/messages?before=${before}`),
    seen: (id) => post('/messages/seen', { id }),
    async sendMessage({ key, text, file }) {
      let sent = null;
      if (file) {
        const { id } = await guard(request('/uploads', {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Cabinet': '1' }, body: file,
        }).then((r) => r.json()));
        sent = { id, name: file.name.slice(0, 500), type: file.type };
      }
      return post('/messages', { request_id: key, text, ...(sent && { file: sent }) });
    },
    media: (id, part) => guard(request(`/media/${id}/${part}`).then((r) => r.blob())),
  };
}
