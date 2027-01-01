// Запити до бекенда. Адреса та сама, що й у панелі: /api/ передає nginx (у Docker) або Vite (npm run dev).
import { leaderOf } from '../lib/dialogs.js';

export class OfflineError extends Error {
  constructor() {
    super("немає зв'язку");
    this.name = 'OfflineError';
  }
}

const REASON = {
  taken: 'розмову вже веде колега',
  own: 'свій сеанс завершують кнопкою «Вийти»',
  ended: 'цей сеанс уже завершено',
  changed: 'розмову щойно змінив колега',
  message: 'пацієнт щойно написав',
  staff: 'цей працівник більше не має доступу',
  source: 'це джерело вимкнено',
  dialog: 'розмову не знайдено',
  cards: 'ClinicCards не відповідає',
  session: 'сеанс завершився',
  upload: 'файл не дійшов до сервера, спробуйте ще раз',
  big: 'файл завеликий',
  file: 'Telegram уже не віддає цей файл',
  calling: 'цьому пацієнтові зараз дзвонить колега',
  visit: 'візиту вже немає в розкладі',
  active: 'візит знову в розкладі',
  task: 'завдання не знайдено',
  handled: 'це завдання вже опрацьовано',
  day: 'цю дату не можна відкрити',
  head: 'розділ лише для головного адміністратора',
  period: 'такий період не можна відкрити',
  closed: 'запит уже опрацював колега',
  linked: 'картку за цим запитом уже підключено, тож лишається «Готово»',
  patient: 'картку не знайдено',
  request: 'запит не знайдено',
  note: 'нотатку не знайдено',
  tag: 'тег не знайдено',
  chat: 'цю людину вже від’єднано від картки',
  telegram: 'Telegram зараз не відповідає',
  label: 'джерело з такою назвою вже є',
  system: 'це службове джерело не можна прибрати в архів',
  texts: 'тексти змінює головний адміністратор або працівник із дозволом',
  edited: 'цей текст щойно змінив колега',
  text: 'такого тексту в боті немає',
  order: 'замовлення не знайдено',
  confirm: 'налаштування щойно змінив колега, перевірте ще раз',
  flag: 'такого перемикача немає',
  tester: 'цю людину вже прибрали з тесту',
  render: 'цю людину додано на сервері (Render), тут прибрати не можна',
  not_linked: 'людина ще не підключила бота',
  unfinished: 'візит ще не завершено в ClinicCards',
  pilot: 'бот у тестовому режимі, а ця людина не в тесті',
  asked: 'анкету на цей візит уже надсилали',
  plan: 'план не знайдено',
  cliniccards: 'ClinicCards зараз не відповідає',
  approve: 'спершу потрібне погодження лікаря',
  empty: 'у плані немає жодного етапу',
  cap_open: 'у плані, де ціна не зросте, сума потрібна в кожному етапі',
  cap_over: 'сума більша за ту, яку вже пообіцяли пацієнтові',
  cap_off: 'пацієнтові вже пообіцяли, що ціна не зросте: цю позначку не зняти',
  published: 'саме цей текст уже опубліковано',
  teen: 'опікуну лікування відкрити не можна: пацієнтові вже 14 або дата народження невідома',
  adult: 'дитині виповнилося 18, тож картку бачить лише вона сама',
  clinic: 'спершу відкрийте доступ до картки в кабінеті',
};

export class ApiError extends Error {
  constructor(status, detail) {
    // Перевірка тексту приходить із поясненням сервера: { code, message }
    super(REASON[detail] || detail?.message || `помилка сервера (${status})`);
    this.name = 'ApiError';
    this.status = status;
    this.detail = typeof detail === 'string' ? detail : detail?.code || null; // екран може пояснити по-своєму: «рядок щойно змінив колега»
  }
}

async function request(path, init) {
  let res;
  try {
    res = await fetch(`/api/panel${path}`, { cache: 'no-store', ...init });
  } catch {
    throw new OfflineError();
  }
  if (res.status >= 502) throw new OfflineError(); // сервер перезапускається або вимкнений
  if (res.ok || res.status === 304) return res;
  const { detail } = await res.json().catch(() => ({}));
  throw new ApiError(res.status, detail);
}

const get = async (path) => (await request(path)).json();
const post = async (path, body = {}) => (await request(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' }, body: JSON.stringify(body),
})).json();

// Файл іде тілом запиту, без назви: вона потрібна лише у відповіді
const upload = async (file) => (await (await request('/uploads', {
  method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Panel': '1' }, body: file,
})).json()).id;

export const auth = {
  session: () => get('/session'),
  login: (code) => post('/login', { code }),
  logout: () => post('/logout'),
};

export const POLL_MS = 4000;

// Що вже прочитано — у цьому браузері: { номер розмови: час останнього побаченого повідомлення }.
function readMarks(key) {
  let marks;
  try { marks = JSON.parse(localStorage.getItem(key)) || {}; } catch { marks = {}; }
  return {
    get: (id) => marks[id] || 0,
    set(id, at) {
      marks = { ...marks, [id]: at };
      try { localStorage.setItem(key, JSON.stringify(marks)); } catch { /* без збереження */ }
    },
  };
}

const lastIn = (d) => d.items.findLast((i) => i.dir === 'in')?.at || 0;

// Справжній сервер: ті самі методи, що й у демо (перелік — у panel/README.md).
// onAuthLost — сервер більше не впускає: сеанс завершився або доступ вимкнено.
export function createServer(me, { onAuthLost = () => {} } = {}) {
  const read = readMarks(`panel.read.${me.id}`);
  const listeners = new Set();
  let state = {
    loading: true, online: true, testMode: false, staleCards: false, cardsUpdatedAt: null, closedMore: false, callsLeft: 0, cancelsLeft: 0, linkRequests: 0,
    meId: me.id, role: me.role, staff: [{ id: me.id, name: me.name, canEditTexts: me.canEditTexts, active: true }], sources: [], dialogs: [],
  };
  let etag = '';
  let started = 0; // номер останнього початого запиту стану
  let applied = 0; // номер запиту, чию відповідь показано
  let failures = 0;
  let timer = null;

  const set = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const unread = (d) => ({
    ...d, unread: d.awaitingReply && (!d.assigneeId || d.assigneeId === state.meId) && lastIn(d) > read.get(d.id),
  });
  const find = (id) => state.dialogs.find((d) => d.id === id);

  function failed(e) {
    if (e instanceof ApiError && e.status === 401) onAuthLost();
    // Одна невдача під час опитування буває й від перезапуску сервера — смугу показуємо з другої поспіль
    failures += 1;
    if (failures >= 2 && state.online) set({ online: false });
  }

  async function load() {
    started += 1;
    const mine = started;
    try {
      const res = await request('/state', { headers: etag ? { 'If-None-Match': etag } : {} });
      const next = res.status === 304 ? null : await res.json();
      failures = 0;
      if (mine < applied) return; // новіша відповідь уже на екрані
      applied = mine;
      if (next) {
        etag = res.headers.get('ETag') || '';
        state = { ...state, meId: next.meId };
        set({ ...next, dialogs: next.dialogs.map(unread), loading: false, online: true });
      } else if (!state.online) set({ online: true });
    } catch (e) {
      failed(e);
      throw e;
    }
  }
  const poll = () => { if (document.visibilityState === 'visible') load().catch(() => {}); };

  // Дія, а за нею одразу свіжий стан. Якщо дія вдалася, а стан не оновився, це не помилка дії.
  async function act(path, body) {
    try {
      await post(path, typeof body === 'function' ? await body() : body);
    } catch (e) {
      if (e instanceof OfflineError) { failures = 1; failed(e); } else if (e.status === 401) onAuthLost();
      else load().catch(() => {}); // сервер відмовив, бо щось змінилося: показуємо, що саме
      throw e;
    }
    await load().catch(() => {});
  }
  const seen = (id) => (find(id) ? leaderOf(find(id)) : null);

  // Дзвінки — окремі запити, не частина /state: список дня потрібен лише на своєму екрані
  const calls = new Map(); // адреса → { etag, data }
  async function cached(path) {
    const known = calls.get(path);
    try {
      const res = await request(path, { headers: known ? { 'If-None-Match': known.etag } : {} });
      if (res.status === 304 && known) return known.data;
      const data = await res.json();
      calls.delete(path);
      calls.set(path, { etag: res.headers.get('ETag') || '', data });
      if (calls.size > 8) calls.delete(calls.keys().next().value);
      return data;
    } catch (e) {
      if (e.status === 401) onAuthLost();
      throw e;
    }
  }
  // Дія з відповіддю. Лічильник «Дзвінки» в меню — у стані, тож оновлюємо й його
  async function send(path, body) {
    try {
      return await post(path, body);
    } catch (e) {
      if (e.status === 401) onAuthLost();
      throw e;
    } finally {
      load().catch(() => {});
    }
  }

  // Повтор після обриву зв'язку йде з тим самим ключем: сервер не надішле відповідь удруге
  const attempts = new Map();
  const thumbs = new Map(); // зменшені фото — у пам'яті, доки відкрита панель

  return {
    subscribe(listener) {
      if (listeners.size === 0) {
        poll();
        timer = setInterval(poll, POLL_MS);
        document.addEventListener('visibilitychange', poll);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        clearInterval(timer);
        document.removeEventListener('visibilitychange', poll);
      };
    },
    getState: () => state,

    // Для статистики: який розділ відкрили. Без відповіді й без помилок на екрані
    view(section) {
      post('/view', { section }).catch(() => {});
    },

    markRead(id) {
      const d = find(id);
      if (!d?.unread) return;
      read.set(id, lastIn(d));
      set({ dialogs: state.dialogs.map((x) => (x.id === id ? { ...x, unread: false } : x)) });
    },
    take: (id) => act(`/dialogs/${id}/take`, { seen: seen(id) }),
    handover: (id, staffId) => act(`/dialogs/${id}/handover`, { seen: seen(id), to: staffId }),
    close: (id) => act(`/dialogs/${id}/close`, { seen: seen(id), last_in: find(id)?.lastIn ?? null }),
    setSource: (id, source) => act(`/dialogs/${id}/source`, { source }),
    // lastIn — останнє повідомлення пацієнта на екрані, коли натиснули «Надіслати»: новіші лишаться без відповіді
    // signed: false — другий і наступні файли тієї самої відповіді, підпис відділу вже є під першим
    async reply(id, text, lastIn = null, { file = null, signed = true } = {}) {
      const before = attempts.get(id);
      const attempt = before?.text === text && before.file === file ? before : { text, file, key: crypto.randomUUID() };
      attempts.set(id, attempt);
      try {
        await act(`/dialogs/${id}/reply`, async () => ({
          text, request_id: attempt.key, last_in: lastIn,
          ...(file && { file: { id: await upload(file), name: file.name.slice(0, 500), type: file.type }, signed }),
        }));
        attempts.delete(id);
      } catch (e) {
        if (!(e instanceof OfflineError)) attempts.delete(id);
        throw e;
      }
      // Результат доставки з'являється за мить — не чекаємо чергового опитування
      setTimeout(poll, 1000);
    },
    // Вміст вкладення. part: 'file' — оригінал, 'thumb' — зменшене зображення
    async media(itemId, part) {
      const path = `/media/${itemId.slice(1)}/${part}`;
      if (thumbs.has(path)) return thumbs.get(path);
      try {
        const blob = await (await request(path)).blob();
        if (part === 'thumb') {
          thumbs.set(path, blob);
          if (thumbs.size > 200) thumbs.delete(thumbs.keys().next().value);
        }
        return blob;
      } catch (e) {
        if (e.status === 401) onAuthLost();
        throw e instanceof ApiError || e instanceof OfflineError ? e : new OfflineError(); // зв'язок обірвався посеред файлу
      }
    },
    reconnect: () => load().catch(() => {}),
    refreshCards: () => act('/refresh-cards'),

    // day — 2026-12-08. Відповідь: { day, today, rows }
    callsDay: (day) => cached(`/calls?day=${encodeURIComponent(day)}`),
    // seen — версія рядка на екрані; повертає { version }. result: ok | miss | move | cancel | null (зняти)
    markCall: (visit, { result, seen, comment }) => send(`/calls/${encodeURIComponent(visit)}/mark`, {
      result, seen, ...(comment !== undefined && { comment }),
    }),
    callingNow: (visit) => send(`/calls/${encodeURIComponent(visit)}/calling`),
    refreshDay: (day) => send('/calls/refresh', { day }),
    // Скасовані й перенесені візити за days днів (7 або 30). Відповідь: { days, rows, more }
    cancelled: (days) => cached(`/calls/cancelled?days=${days}`),
    // reason — код із lib/cancels.js або null (зняти); seen — версія рядка на екрані. Повертає { version }
    setReason: (visit, { reason, seen, comment }) => send(`/calls/${encodeURIComponent(visit)}/reason`, {
      reason, seen, ...(comment !== undefined && { comment }),
    }),
    // state: active | done. Відповідь: { state, tasks }
    callTasks: (state) => cached(`/calls/tasks?state=${state}`),
    taskAction: (id, action) => send(`/calls/tasks/${id}/${action}`),

    // Статистика за дні from–to включно (2026-12-01). Відповідь — report() у backend/app/services/stats.py
    stats: (from, to) => cached(`/stats?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),

    // Джерела за days днів (7, 30, 90; 0 — увесь час). Відповідь — listing() у backend/app/services/sources.py
    sources: (days) => cached(`/sources?days=${days}`),
    surveys: ({ days = 30, doctor = '', only = '', page = 0 } = {}) => cached(`/surveys?${new URLSearchParams({ days, doctor, only, page })}`),
    feedback: (page = 0) => cached(`/surveys/feedback?page=${page}`),
    audit: ({ days = 7, staff = null, kind = '', page = 0 } = {}) => cached(`/audit?${new URLSearchParams({ days, kind, page, ...(staff ? { staff } : {}) })}`),
    endSession: (id) => send(`/audit/sessions/${id}/end`),
    // Перемикачі бота й тестувальники. Відповідь — overview() у backend/app/services/app_settings.py
    settings: () => cached('/settings'),
    // confirm: true — людина погодилася у вікні «Точно?»; без згоди сервер відмовить (409 confirm)
    setFlag: (key, on, confirm = false) => send(`/settings/flags/${encodeURIComponent(key)}`, { on, confirm }),
    removeTester: (ref) => send(`/settings/testers/${ref}/remove`),
    // Усі чати картки одразу: в тестувальники чи з них
    setTester: (id, on) => send(`/patients/${encodeURIComponent(id)}/tester`, { on }),
    orders: ({ days = 7, q = '', delivery = '', page = 0 } = {}) => cached(`/orders?${new URLSearchParams({ days, q, delivery, page })}`),
    order: (id) => cached(`/orders/${id}`),
    texts: () => cached('/texts'),
    saveText: (key, value, base) => send(`/texts/${encodeURIComponent(key)}`, { value, base }),
    resetText: (key, base) => send(`/texts/${encodeURIComponent(key)}/reset`, { base }),
    // Лише головному. Відповідь: { id }
    createSource: ({ category, label }) => send('/sources', { category, label }),
    // label, active — те, що змінюється; решту не передаємо
    changeSource: (id, change) => send(`/sources/${id}`, change),
    // Адреса картинки QR: kind — svg | png; download — віддати файлом
    qrUrl: (id, kind, download = false) => `/api/panel/sources/${id}/qr.${kind}${download ? '?download=1' : ''}`,

    // Пошук: { q, tag, page }. Відповідь — search() у backend/app/services/panel_patients.py і всі теги
    patients: ({ q = '', tag = null, page = 0 } = {}) => cached(`/patients?${new URLSearchParams({ q, page, ...(tag && { tag }) })}`),
    // Картка за id картки або t<Telegram ID> для людини без картки
    patient: (id) => cached(`/patients/${encodeURIComponent(id)}`),
    addNote: (id, text) => send(`/patients/${encodeURIComponent(id)}/notes`, { text }),
    deleteNote: (id, noteId) => send(`/patients/${encodeURIComponent(id)}/notes/${noteId}/delete`),
    // { tag, on } — наявний тег; { name } — новий (лише головному)
    setTag: (id, change) => send(`/patients/${encodeURIComponent(id)}/tags`, change),
    setContact: (id, { channel, time }) => send(`/patients/${encodeURIComponent(id)}/contact`, { channel, time }),
    // Доступ однієї людини (chat) до цієї картки в кабінеті пацієнта
    setCabinet: (id, chat, open) => send(`/patients/${encodeURIComponent(id)}/cabinet`, { chat, open }),
    // Доступ людини до планів лікування: медичні дані, окремий дозвіл
    setCare: (id, chat, open) => send(`/patients/${encodeURIComponent(id)}/care`, { chat, open }),
    // Плани лікування. Відповідь — details() у backend/app/services/plans.py; rev — версія чернетки на екрані
    plan: (id, plan) => get(`/patients/${encodeURIComponent(id)}/plans/${plan}`).catch((e) => { if (e.status === 401) onAuthLost(); throw e; }),
    planSource: (id) => get(`/patients/${encodeURIComponent(id)}/plan-source`), // план із ClinicCards, лише читання: services/plan_source.py
    createPlan: (id, body) => send(`/patients/${encodeURIComponent(id)}/plans`, body),
    savePlan: (id, plan, rev, body) => send(`/patients/${encodeURIComponent(id)}/plans/${plan}`, { rev, body }),
    submitPlan: (id, plan, rev) => send(`/patients/${encodeURIComponent(id)}/plans/${plan}/submit`, { rev }),
    approvePlan: (id, plan, rev, doctor) => send(`/patients/${encodeURIComponent(id)}/plans/${plan}/approve`, { rev, doctor }),
    // + sent: скільком людям пішло сповіщення
    publishPlan: (id, plan, rev) => send(`/patients/${encodeURIComponent(id)}/plans/${plan}/publish`, { rev }),
    hidePlan: (id, plan) => send(`/patients/${encodeURIComponent(id)}/plans/${plan}/hide`),
    // Попросити оцінити завершений візит. Одне запрошення на візит
    sendSurvey: (id, visit) => send(`/patients/${encodeURIComponent(id)}/visits/${encodeURIComponent(visit)}/survey`),
    // Одноразове посилання в бот: { link, hours }
    invite: (id) => send(`/patients/${encodeURIComponent(id)}/invite`),
    linkRequests: () => cached('/patients/requests'),
    // relation: self | guardian. Відповідь: { done } — запит закрито, якщо картка була одна
    linkPatient: (requestId, patient, relation) => send(`/patients/requests/${requestId}/link`, { patient, relation }),
    // result: done | rejected (людина отримає повідомлення, що картку не знайдено)
    closeRequest: (requestId, result) => send(`/patients/requests/${requestId}/close`, { result }),
  };
}
