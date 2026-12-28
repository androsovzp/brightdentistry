// Демо-сервер: тримає вигадані розмови в пам'яті й поводиться як майбутній бекенд.
// Екрани знають лише про методи нижче (перелік — у panel/README.md), тож замінити його на справжній можна без змін в екранах.
import { ApiError, OfflineError } from './client.js';
import {
  buildAudit, buildCalls, buildCancels, buildDialogs, buildFeedback, buildLinkRequests, buildOrders, buildPatients, buildSettings, buildSources, buildStats, buildSurveys, buildTasks, buildTexts, buildTgOnly, DEMO_BOT, DEMO_TAGS,
  ME, nextId, SOURCES, sourceNumbers, STAFF,
} from './demoData.js';
import { createPlans } from './demoPlans.js';
import { PAGE_SIZE } from '../lib/patients.js';
import { rangeError } from '../lib/stats.js';
import { isLow, PAGE_SIZE as SURVEY_PAGE, summarize } from '../lib/surveys.js';
import { PAGE_SIZE as AUDIT_PAGE, PERIODS as AUDIT_PERIODS } from '../lib/audit.js';
import { PAGE_SIZE as ORDER_PAGE } from '../lib/orders.js';
import { TEST_MODE } from '../lib/settings.js';
import { check as checkText } from '../lib/texts.js';
import { dayKey } from '../lib/time.js';

// Замість файлів із Telegram: намальована картинка й секунда тону
const picture = () => new Blob([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1200"><rect width="900" height="1200" fill="#FBE4F1"/><rect x="150" y="150" width="600" height="900" rx="24" fill="#fff"/>${[300, 400, 500, 600, 700].map((y) => `<rect x="230" y="${y}" width="440" height="28" rx="14" fill="#E5DEE2"/>`).join('')}<text x="450" y="940" font-size="56" font-family="sans-serif" text-anchor="middle" fill="#A3166F">Вигадане фото</text></svg>`], { type: 'image/svg+xml' });
function tone() {
  const rate = 8000;
  const wav = new DataView(new ArrayBuffer(44 + rate));
  [...'RIFF'].forEach((c, i) => wav.setUint8(i, c.charCodeAt(0)));
  wav.setUint32(4, 36 + rate, true);
  [...'WAVEfmt '].forEach((c, i) => wav.setUint8(8 + i, c.charCodeAt(0)));
  [[16, 16, 4], [20, 1, 2], [22, 1, 2], [24, rate, 4], [28, rate, 4], [32, 1, 2], [34, 8, 2]].forEach(([at, v, n]) => (n === 4 ? wav.setUint32(at, v, true) : wav.setUint16(at, v, true)));
  [...'data'].forEach((c, i) => wav.setUint8(36 + i, c.charCodeAt(0)));
  wav.setUint32(40, rate, true);
  for (let i = 0; i < rate; i += 1) wav.setUint8(44 + i, 128 + Math.round(40 * Math.sin((i / rate) * 2 * Math.PI * 440)));
  return new Blob([wav], { type: 'audio/wav' });
}

// Замість QR-коду із сервера: візерунок, схожий на QR, з написом «Демо». Сканувати його не треба
function fakeQr(seed) {
  let x = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const cells = [];
  const finder = (r, c) => [[0, 0], [0, 18], [18, 0]].some(([fr, fc]) => r >= fr && r < fr + 7 && c >= fc && c < fc + 7);
  for (let r = 0; r < 25; r += 1) {
    for (let c = 0; c < 25; c += 1) {
      x = (x * 1103515245 + 12345) >>> 0;
      if (!finder(r, c) && x % 3 === 0) cells.push(`M${c + 4} ${r + 4}h1v1h-1z`);
    }
  }
  const eye = (r, c) => `M${c + 4} ${r + 4}h7v7h-7zM${c + 5} ${r + 5}v5h5v-5zM${c + 6} ${r + 6}h3v3h-3z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 33 33"><rect width="33" height="33" fill="#fff"/><path fill="#2B1A27" fill-rule="evenodd" d="${cells.join('')}${eye(0, 0)}${eye(0, 18)}${eye(18, 0)}"/><rect x="11.5" y="14.5" width="10" height="4" rx="1" fill="#fff"/><text x="16.5" y="17.6" font-size="2.6" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#A3166F">ДЕМО</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const kindOf = (file) => (/^image\/(jpeg|png|webp)$/.test(file.type) ? 'photo' : file.type === 'video/mp4' ? 'video' : 'document');

const DAY_MS = 86_400_000;
const CALLING_MS = 3 * 60_000;

export function createDemoServer({ now = () => Date.now(), latency = 600 } = {}) {
  const listeners = new Set();
  const days = new Map(); // день → рядки «Дзвінків», змінені в демо
  let tasks = buildTasks(now());
  const cancels = buildCancels(now());
  let sources = buildSources(dayKey(now()));
  let people = buildPatients(now());
  let tgOnly = buildTgOnly();
  let requests = buildLinkRequests(now());
  let tags = [...DEMO_TAGS];
  let audit = buildAudit(now());
  let botTexts = buildTexts(now());
  let settings = buildSettings(now());
  let shopOrders = buildOrders(now());
  const tomorrow = () => dayKey(now() + DAY_MS);
  const rowsOf = (key) => {
    if (!days.has(key)) days.set(key, buildCalls(key));
    return days.get(key);
  };
  const textsAllowed = () => {
    if (state.role !== 'head' && !state.staff.find((x) => x.id === state.meId)?.canEditTexts) throw new ApiError(403, 'texts');
  };
  const textOf = (key, base) => {
    const item = botTexts.texts.find((t) => t.key === key);
    if (!item) throw new ApiError(404, 'text');
    if (item.value !== base) throw new ApiError(409, 'edited');
    return item;
  };
  const putText = (item, patch) => {
    const next = { ...item, ...patch };
    botTexts = { ...botTexts, texts: botTexts.texts.map((t) => (t.key === item.key ? next : t)) };
    return next;
  };
  // Налаштування — як на сервері (services/app_settings.py)
  const headOnly = () => { if (state.role !== 'head') throw new ApiError(403, 'head'); };
  const needsConfirm = (key, on) => (['auto_reminders_enabled', 'surveys_enabled'].includes(key)
    ? on && !state.testMode : key === TEST_MODE ? !on : on);
  const logged = (event, extra) => { audit = { ...audit, rows: [{ id: nextId(), at: now(), staffId: state.meId, event, via: 'panel', ...extra }, ...audit.rows] }; };
  const chatsOf = (id) => (id.startsWith('t') ? tgOnly.filter((u) => u.id === id).map(() => Number(id.slice(1)))
    : (people.find((p) => p.id === id)?.chats || []).map((c) => c.tgId));
  const plans = createPlans({
    now, nextId, logged, me: () => STAFF.find((x) => x.id === state.meId).name,
    readers: (id) => (people.find((p) => p.id === id)?.chats || []).filter((c) => c.cabinet.care.at && !c.cabinet.reason).map((c) => c.name),
  });
  const isTester = (tgId) => settings.testers.some((t) => t.tgId === tgId);
  // Чому не прийде нагадування і чи людина в тесті
  const reachOf = (id, chats, service) => {
    const ids = chatsOf(id);
    const blockers = chats.map((c, i) => [
      ...(state.testMode && !isTester(ids[i]) ? ['not_tester'] : []), ...(service ? [] : ['no_consent']), ...(c.blocked ? ['blocked'] : []),
    ]);
    const inside = settings.testers.filter((t) => ids.includes(t.tgId));
    return {
      reminders: [
        ...(settings.flags.auto_reminders_enabled.on ? [] : ['auto_off']), ...(id.startsWith('t') || !ids.length ? ['not_linked'] : []),
        ...(blockers.length && blockers.every((b) => b.length) ? [...new Set(blockers.flat())] : []),
      ],
      tester: !inside.length ? null : inside.length < ids.length ? 'some' : inside.some((t) => t.source === 'bot') ? 'bot' : 'render',
    };
  };
  const callsLeft = () => rowsOf(tomorrow()).filter((r) => r.kind === 'todo').length;
  const cancelledSince = (days) => cancels.filter((r) => dayKey(Math.max(r.at, r.noticedAt || 0)) >= dayKey(now() - days * DAY_MS));
  const cancelsLeft = () => cancelledSince(7).filter((r) => r.kind === 'cancelled' && !r.mark).length;
  let delivery = Promise.resolve();
  const sent = new Map(); // файли, «надіслані» в демо
  const initial = () => ({
    loading: false,
    online: true,
    testMode: false,
    staleCards: false,
    cardsUpdatedAt: now() - 3 * 60_000,
    meId: ME,
    role: 'admin',
    staff: STAFF,
    sources: SOURCES,
    dialogs: buildDialogs(now()),
    callsLeft: callsLeft(),
    cancelsLeft: cancelsLeft(),
    linkRequests: buildLinkRequests(now()).length,
  });
  let state = initial();

  const set = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const get = (id) => state.dialogs.find((d) => d.id === id);
  const update = (id, fn) => set({ dialogs: state.dialogs.map((d) => (d.id === id ? fn(d) : d)) });
  const event = (kind, staffId, extra) => ({ id: nextId(), dir: 'event', kind, at: now(), staffId, ...extra });
  const wait = () => new Promise((r) => { setTimeout(r, latency); });
  const guard = () => { if (!state.online) throw new OfflineError(); };

  const assign = (id, staffId, kind, actorId) => update(id, (d) => ({
    ...d, status: 'in_work', assigneeId: staffId, items: [...d.items, event(kind, actorId, { toId: staffId })],
  }));

  const api = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState: () => state,

    markRead(id) {
      if (get(id)?.unread) update(id, (d) => ({ ...d, unread: false }));
    },
    async take(id) {
      guard();
      const d = get(id);
      if (d.assigneeId === state.meId && d.status !== 'closed') return;
      assign(id, state.meId, 'taken', state.meId);
    },
    async handover(id, staffId) {
      guard();
      assign(id, staffId, 'handed_over', state.meId);
    },
    async close(id) {
      guard();
      update(id, (d) => ({ ...d, status: 'closed', awaitingReply: false, unread: false, items: [...d.items, event('closed', state.meId)] }));
    },
    async setSource(id, sourceId) {
      guard();
      update(id, (d) => ({ ...d, sourceId, source: SOURCES.find((s) => s.id === sourceId).label }));
    },
    // Відповідь у нічийній розмові бере її на вас — так само, як у боті.
    // Проміс завершується, коли сервер прийняв текст; результат доставки приходить пізніше зі станом.
    async reply(id, text, lastIn, { file } = {}) {
      guard();
      const msg = { id: nextId(), dir: 'out', at: now(), text, staffId: state.meId, delivery: 'sending' };
      if (file) {
        const type = kindOf(file);
        sent.set(msg.id, file);
        msg.media = { type, name: file.name, size: file.size, mime: file.type, thumb: type === 'photo' };
      }
      update(id, (d) => ({
        ...d, status: 'in_work', assigneeId: state.meId, unread: false,
        items: [...d.items, ...(d.assigneeId === state.meId ? [] : [event('taken', state.meId, { toId: state.meId })]), msg],
      }));
      delivery = wait().then(() => {
        const blocked = get(id)?.patient.blocked;
        update(id, (d) => ({
          ...d, awaitingReply: blocked ? d.awaitingReply : d.items.some((i) => i.dir === 'in' && i.at > msg.at),
          items: d.items.map((i) => (i.id === msg.id ? { ...i, delivery: blocked ? 'failed' : 'ok', error: blocked ? 'пацієнт заблокував бота' : undefined } : i)),
        }));
      });
    },
    async media(itemId) {
      guard();
      await wait();
      if (sent.has(itemId)) return sent.get(itemId);
      const { media } = state.dialogs.flatMap((d) => d.items).find((i) => i.id === itemId);
      return media.type === 'photo' ? picture() : media.type === 'voice' ? tone() : new Blob(['Вигаданий документ'], { type: 'application/octet-stream' });
    },
    // Дзвінки — ті самі правила, що й на сервері (services/calls.py)
    async callsDay(day) {
      guard();
      await wait();
      return { day, today: dayKey(now()), rows: rowsOf(day).map((r) => ({ ...r, calling: r.calling && now() - r.calling.at < CALLING_MS ? r.calling : null })) };
    },
    async markCall(visit, { result, seen, comment }) {
      guard();
      await wait();
      const row = [...days.values()].flat().find((r) => r.visit === visit);
      if (!row) throw new ApiError(404, 'visit');
      if (row.version !== seen) throw new ApiError(409, 'changed');
      if (row.calling && row.calling.staffId !== state.meId && now() - row.calling.at < CALLING_MS) throw new ApiError(409, 'calling');
      if (result !== (row.mark?.result ?? null)) {
        row.mark = result ? { result, comment: row.mark?.comment ?? null, staffId: state.meId, at: now() } : null;
        row.kind = result ? 'done' : 'todo';
        row.needCc = Boolean(result && result !== 'ok');
        row.ccPending = result === 'ok';
        if (result === 'ok') {
          const version = row.version + 1;
          setTimeout(() => { // «Підтверджено» сервер ставить у ClinicCards сам, коли «Скасувати» вже не натиснуть
            if (row.version !== version || row.mark?.result !== 'ok') return;
            Object.assign(row, { ccPending: false, status: 'CONFIRMED', statusLabel: 'Підтверджено' });
          }, 10_000);
        }
      }
      if (comment !== undefined && row.mark) row.mark.comment = comment?.trim() || null;
      row.calling = null;
      row.version += 1;
      set({ callsLeft: callsLeft() });
      return { version: row.version };
    },
    async callingNow(visit) {
      guard();
      const row = [...days.values()].flat().find((r) => r.visit === visit);
      if (row?.calling && row.calling.staffId !== state.meId && now() - row.calling.at < CALLING_MS) throw new ApiError(409, 'calling');
      if (row) row.calling = { staffId: state.meId, at: now() };
    },
    async refreshDay() {
      guard();
      await wait();
    },
    // Причини скасувань — як на сервері (services/cancels.py)
    async cancelled(days) {
      guard();
      await wait();
      return { days, rows: cancelledSince(days).map((r) => ({ ...r })), more: false };
    },
    async setReason(visit, { reason, seen, comment }) {
      guard();
      await wait();
      const row = cancels.find((r) => r.visit === visit);
      if (!row) throw new ApiError(404, 'visit');
      if (row.version !== seen) throw new ApiError(409, 'changed');
      if (reason !== (row.mark?.reason ?? null)) row.mark = reason ? { reason, comment: row.mark?.comment ?? null, staffId: state.meId, at: now() } : null;
      if (comment !== undefined && row.mark) row.mark = { ...row.mark, comment: comment?.trim() || null };
      row.version += 1;
      set({ cancelsLeft: cancelsLeft() });
      return { version: row.version };
    },
    async callTasks(which) {
      guard();
      await wait();
      const statuses = which === 'done' ? ['done', 'dismissed'] : ['open', 'in_progress'];
      return { state: which, tasks: tasks.filter((t) => statuses.includes(t.status)) };
    },
    async taskAction(id, action) {
      guard();
      await wait();
      const task = tasks.find((t) => t.id === id);
      if (!task) throw new ApiError(404, 'task');
      if (!['open', 'in_progress'].includes(task.status)) throw new ApiError(409, 'handled');
      if (task.status === 'in_progress' && ![null, state.meId].includes(task.assigneeId) && action !== 'grab') throw new ApiError(409, 'taken');
      const me = STAFF.find((x) => x.id === state.meId).name;
      const status = { take: 'in_progress', grab: 'in_progress', done: 'done', dismiss: 'dismissed' }[action];
      tasks = tasks.map((t) => (t.id === id ? {
        ...t, status, assigneeId: state.meId, updatedAt: now(),
        outcome: status === 'in_progress' ? t.outcome : `${status === 'done' ? 'Виконано' : 'Відхилено'}: ${me}`,
      } : t));
    },

    // Статистика — лише головному адміністраторові, як на сервері (api/panel_stats.py)
    async stats(from, to) {
      guard();
      await wait();
      if (state.role !== 'head') throw new ApiError(403, 'head');
      if (rangeError(from, to, dayKey(now()))) throw new ApiError(400, 'period');
      return buildStats(from, to, dayKey(now()));
    },

    // Джерела бачать усі, змінює лише головний — як на сервері (api/panel_sources.py)
    async sources(days) {
      guard();
      await wait();
      if (![7, 30, 90, 0].includes(days)) throw new ApiError(400, 'period');
      const rows = sources.map(({ part, ...s }) => ({
        ...s, ...sourceNumbers({ ...s, part }, days), link: s.system ? null : `https://t.me/${DEMO_BOT}?start=s_${s.code}`,
      }));
      const total = rows.reduce((a, r) => a + r.new, 0) + Math.round(days === 0 ? 260 : days * 1.2);
      return { days, bot: DEMO_BOT, total, unknown: total - rows.reduce((a, r) => a + r.new, 0), sources: rows };
    },
    async createSource({ category, label }) {
      guard();
      await wait();
      if (state.role !== 'head') throw new ApiError(403, 'head');
      if (sources.some((s) => s.active && s.label.toLocaleLowerCase('uk') === label.trim().toLocaleLowerCase('uk'))) throw new ApiError(409, 'label');
      const id = Math.max(...sources.map((s) => s.id)) + 1;
      const prefix = { organic: 'o', paid: 'ad', recommendation: 'rec', doctor: 'dr', partner: 'pt', entry: 'e' }[category];
      sources = [...sources, {
        id, code: `${prefix}${id}`, category, label: label.trim(), part: 0, active: true, system: false,
        createdAt: dayKey(now()), createdBy: STAFF.find((s) => s.id === state.meId).name,
      }];
      return { id };
    },
    async changeSource(id, { label, active }) {
      guard();
      await wait();
      if (state.role !== 'head') throw new ApiError(403, 'head');
      const src = sources.find((s) => s.id === id);
      if (!src) throw new ApiError(404, 'source');
      const next = label === undefined ? src.label : label.trim();
      if ((label !== undefined || active) && sources.some((s) => s.id !== id && s.active && s.label.toLocaleLowerCase('uk') === next.toLocaleLowerCase('uk'))) {
        throw new ApiError(409, 'label');
      }
      if (active !== undefined && src.system) throw new ApiError(409, 'system');
      sources = sources.map((s) => (s.id === id ? { ...s, label: next, active: active ?? s.active } : s));
      return { ok: true };
    },
    qrUrl: (id) => fakeQr(sources.find((s) => s.id === id)?.code || String(id)),

    // Пацієнти — як на сервері (api/panel_patients.py): пошук, картка, нотатки, теги, зв'язок, запрошення, запити
    async patients({ q = '', tag = null, page = 0 } = {}) {
      guard();
      await wait();
      const words = q.trim().toLocaleLowerCase('uk').split(/\s+/).filter(Boolean);
      const digits = q.replace(/\D/g, '');
      const hit = (p) => (digits.length >= 5
        ? p.phones.some((x) => x.replace(/\D/g, '').endsWith(digits.slice(-9)))
        : words.every((w) => `${p.name} ${p.code || ''}`.toLocaleLowerCase('uk').includes(w)));
      const found = people.filter((p) => !p.missing && hit(p) && (!tag || p.tags.some((t) => t.id === tag)))
        .sort((a, b) => a.name.localeCompare(b.name, 'uk'));
      const flags = (p) => ({ telegram: p.chats.length > 0, linked: p.chats.length > 0, canWrite: p.chats.some((c) => !c.blocked) });
      return {
        q, tag, page, pageSize: PAGE_SIZE, total: found.length, tags,
        rows: found.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((p) => ({
          id: p.id, name: p.name, code: p.code, phones: p.phones, birthday: p.birthday, tags: p.tags, ...flags(p),
        })),
        tgOnly: words.length && page === 0 && !tag
          ? tgOnly.filter((u) => words.every((w) => `${u.name} ${u.username || ''}`.toLocaleLowerCase('uk').includes(w)))
            .map((u) => ({ id: u.id, name: u.name, username: u.username, phone: u.phones[0] || null, canWrite: u.canWrite }))
          : [],
      };
    },
    async patient(id) {
      guard();
      await wait();
      const u = tgOnly.find((x) => x.id === id);
      if (u) {
        return { ...u, telegram: true, linked: false, chats: [{ name: u.name, username: u.username, relation: null, blocked: !u.canWrite, dialogId: null }],
          openRequest: requests.some((r) => r.id === u.openRequest) ? u.openRequest : null, ...reachOf(id, [{ blocked: !u.canWrite }], true) };
      }
      const p = people.find((x) => x.id === id);
      if (!p) throw new ApiError(404, 'patient');
      return {
        ...p, telegram: p.chats.length > 0, linked: p.chats.length > 0, canWrite: p.chats.some((c) => !c.blocked),
        chats: p.chats.map(({ tgId, ...c }) => c), // Telegram ID, як і на сервері, панелі не віддаємо
        plans: plans.list(id),
        notes: p.notes.map(({ authorId, ...n }) => ({ ...n, mine: authorId === state.meId })), allTags: tags,
        ...reachOf(id, p.chats, p.consents.service),
      };
    },
    async addNote(id, text) {
      guard();
      await wait();
      const p = people.find((x) => x.id === id);
      if (!p) throw new ApiError(404, 'patient');
      const note = { id: nextId(), text: text.trim(), at: now(), author: STAFF.find((x) => x.id === state.meId).name, authorId: state.meId };
      people = people.map((x) => (x === p ? { ...x, notes: [note, ...x.notes] } : x));
      return { id: note.id };
    },
    async deleteNote(id, noteId) {
      guard();
      await wait();
      const p = people.find((x) => x.id === id);
      if (!p?.notes.some((n) => n.id === noteId)) throw new ApiError(404, 'note');
      people = people.map((x) => (x === p ? { ...x, notes: x.notes.filter((n) => n.id !== noteId) } : x));
      return { ok: true };
    },
    async setTag(id, { tag, name, on = true }) {
      guard();
      await wait();
      const p = people.find((x) => x.id === id);
      if (!p) throw new ApiError(404, 'patient');
      let t = tags.find((x) => x.id === tag);
      if (name !== undefined) {
        if (state.role !== 'head') throw new ApiError(403, 'head');
        t = tags.find((x) => x.name.toLocaleLowerCase('uk') === name.trim().toLocaleLowerCase('uk'));
        if (!t) {
          t = { id: nextId(), name: name.trim() };
          tags = [...tags, t].sort((a, b) => a.name.localeCompare(b.name, 'uk'));
        }
      }
      if (!t) throw new ApiError(404, 'tag');
      const rest = p.tags.filter((x) => x.id !== t.id);
      people = people.map((x) => (x === p ? { ...x, tags: on ? [...rest, t].sort((a, b) => a.name.localeCompare(b.name, 'uk')) : rest } : x));
      return { ok: true };
    },
    async setContact(id, { channel, time }) {
      guard();
      await wait();
      const p = people.find((x) => x.id === id);
      if (!p) throw new ApiError(404, 'patient');
      people = people.map((x) => (x === p ? { ...x, preferred: { channel: channel || null, time: time?.trim() || null } } : x));
      return { ok: true };
    },
    async sendSurvey(id, visit) {
      guard();
      await wait();
      const p = people.find((x) => x.id === id);
      const v = p?.visits.find((x) => x.id === visit);
      if (!v) throw new ApiError(404, 'visit');
      if (v.status !== 'VISITED') throw new ApiError(409, 'unfinished');
      if (!p.chats.length) throw new ApiError(409, 'not_linked');
      if (v.survey) throw new ApiError(409, 'asked');
      people = people.map((x) => (x === p ? { ...x, visits: x.visits.map((y) => (y === v ? { ...y, survey: 'sent' } : y)) } : x));
      logged('patient', { action: 'survey', patientId: id });
      return { ok: true };
    },
    async setCabinet(id, chat, open) {
      guard();
      await wait();
      const p = people.find((x) => x.id === id);
      const c = p?.chats.find((x) => x.cabinet.chat === chat);
      if (!c) throw new ApiError(404, 'chat');
      const closed = open ? { reason: null, closedAt: null, closedBy: null }
        : { reason: 'clinic', closedAt: now(), closedBy: STAFF.find((x) => x.id === state.meId).name };
      people = people.map((x) => (x === p ? { ...x, chats: x.chats.map((y) => (y === c ? { ...y, cabinet: { ...y.cabinet, ...closed } } : y)) } : x));
      logged('patient', { action: open ? 'cabinet_open' : 'cabinet_close', patientId: id });
      return { ok: true };
    },
    async setCare(id, chat, open) {
      guard();
      await wait();
      const p = people.find((x) => x.id === id);
      const c = p?.chats.find((x) => x.cabinet.chat === chat);
      if (!c) throw new ApiError(404, 'chat');
      const { reason, care } = c.cabinet;
      if (open && (reason || care.refusal)) throw new ApiError(409, reason || care.refusal);
      const cabinet = { ...c.cabinet, care: { ...care, at: open ? now() : null } };
      people = people.map((x) => (x === p ? { ...x, chats: x.chats.map((y) => (y === c ? { ...y, cabinet } : y)) } : x));
      logged('patient', { action: open ? 'care_open' : 'care_close', patientId: id });
      return { ok: true };
    },
    ...Object.fromEntries(Object.entries({
      plan: 'get', planSource: 'source', createPlan: 'create', savePlan: 'save', submitPlan: 'submit', approvePlan: 'approve', publishPlan: 'publish', hidePlan: 'hide',
    }).map(([method, action]) => [method, async (...args) => { guard(); await wait(); return plans[action](...args); }])),
    async invite(id) {
      guard();
      await wait();
      if (!people.some((x) => x.id === id)) throw new ApiError(404, 'patient');
      return { link: `https://t.me/${DEMO_BOT}?start=inv_demo${nextId()}`, hours: 72 };
    },
    async surveys({ days = 30, doctor = '', only = '', page = 0 } = {}) {
      guard();
      await wait();
      if (![7, 30, 90, 0].includes(days)) throw new ApiError(400, 'period');
      const from = days ? dayKey(now() - (days - 1) * 86_400_000) : '';
      const all = buildSurveys(now()).filter((s) => dayKey(s.visitAt) >= from);
      const done = all.filter((s) => s.answeredAt).sort((a, b) => b.answeredAt - a.answeredAt);
      const rows = done.filter((s) => !doctor || s.doctor === doctor);
      const byName = new Map();
      done.forEach((s) => byName.set(s.doctor, [...(byName.get(s.doctor) || []), s]));
      const listed = rows.filter((s) => (only !== 'low' || isLow(s)) && (only !== 'comments' || s.csatComment || s.npsComment));
      const name = (pid) => people.find((p) => p.id === pid)?.name ?? null;
      return {
        days, doctor, only, doctors: [...byName.keys()].sort((a, b) => a.localeCompare(b, 'uk')),
        summary: { ...summarize(rows), invited: all.filter((s) => !doctor || s.doctor === doctor).length, low: rows.filter(isLow).length },
        byDoctor: [...byName].map(([n, group]) => ({ name: n, ...summarize(group) })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'uk')),
        total: listed.length, page, pageSize: SURVEY_PAGE,
        rows: listed.slice(page * SURVEY_PAGE, (page + 1) * SURVEY_PAGE).map(({ invited, ...s }) => ({
          ...s, patientId: name(s.patientId) ? s.patientId : null, patient: name(s.patientId), low: isLow(s),
        })),
      };
    },
    async feedback(page = 0) {
      guard();
      await wait();
      const all = buildFeedback(now());
      return {
        total: all.length, page, pageSize: SURVEY_PAGE,
        rows: all.slice(page * SURVEY_PAGE, (page + 1) * SURVEY_PAGE).map((f) => ({
          ...f, patients: f.patients.map((id) => ({ id, name: people.find((p) => p.id === id)?.name })).filter((p) => p.name),
        })),
      };
    },
    async audit({ days = 7, staff = null, kind = '', page = 0 } = {}) {
      guard();
      await wait();
      if (state.role !== 'head') throw new ApiError(403, 'head');
      if (!AUDIT_PERIODS.some((p) => p.days === days)) throw new ApiError(400, 'period');
      const from = dayKey(now() - (days - 1) * 86_400_000);
      const kinds = { access: ['login', 'logout', 'revoke'], views: ['view'], patients: ['patient'], settings: ['settings.change', 'settings.tester'] }[kind];
      const rows = audit.rows.filter((r) => dayKey(r.at) >= from && (!staff || r.staffId === staff) && (!kinds || kinds.includes(r.event)));
      const person = (id) => STAFF.find((x) => x.id === id);
      return {
        days, staffId: staff, kind, page, pageSize: AUDIT_PAGE, total: rows.length,
        staff: STAFF.map(({ id, name, role, active }) => ({ id, name, role, active })).sort((a, b) => a.name.localeCompare(b.name, 'uk')),
        sessions: audit.sessions.map((x) => ({
          ...x, name: person(x.staffId).name, role: person(x.staffId).role, mine: x.staffId === state.meId, disabled: !person(x.staffId).active,
        })),
        rows: rows.slice(page * AUDIT_PAGE, (page + 1) * AUDIT_PAGE).map((r) => {
          const p = r.patientId && people.find((x) => x.id === r.patientId);
          return {
            section: null, device: null, action: null, request: null, tgOnly: false, target: null, ...r,
            staff: person(r.staffId)?.name ?? 'Невідомий працівник', patientId: p ? p.id : null, patient: p ? p.name : null,
          };
        }),
      };
    },
    async settings() {
      guard();
      await wait();
      headOnly();
      const linked = people.filter((p) => p.chats.length);
      const soon = (list) => list.reduce((n, p) => n + p.visits.filter((v) => v.ahead && v.at - now() < 2 * DAY_MS && !v.reminder).length, 0);
      const item = (key, on, { changedAt, changedBy }) => ({ key, on, confirm: needsConfirm(key, !on), changedAt, changedBy });
      return {
        testMode: item(TEST_MODE, state.testMode, settings.testModeChange),
        flags: Object.entries(settings.flags).map(([key, f]) => item(key, f.on, f)),
        testers: settings.testers.map((t) => {
          const mine = linked.filter((p) => p.chats.some((c) => c.tgId === t.tgId));
          const chat = mine[0]?.chats.find((c) => c.tgId === t.tgId) || tgOnly.find((u) => u.id === `t${t.tgId}`) || t;
          return {
            ref: `demo${t.tgId}`, name: chat.name || null, username: chat.username || null, blocked: Boolean(chat.blocked), staff: Boolean(t.staff),
            patients: mine.map(({ id, name }) => ({ id, name })), source: t.source,
          };
        }),
        linked: linked.length, due: { testers: soon(linked.filter((p) => p.chats.some((c) => isTester(c.tgId)))), everyone: soon(linked) },
        leadHours: 48, sendFrom: '09:00', sendTo: '20:00',
      };
    },
    async setFlag(key, on, confirm = false) {
      guard();
      await wait();
      headOnly();
      if (key !== TEST_MODE && !settings.flags[key]) throw new ApiError(404, 'flag');
      if (needsConfirm(key, on) && !confirm) throw new ApiError(409, 'confirm');
      if ((key === TEST_MODE ? state.testMode : settings.flags[key].on) === on) return { changed: false };
      const change = { changedAt: now(), changedBy: STAFF.find((x) => x.id === state.meId).name };
      if (key === TEST_MODE) settings = { ...settings, testModeChange: change };
      else settings = { ...settings, flags: { ...settings.flags, [key]: { on, ...change } } };
      logged('settings.change', { key, on });
      if (key === TEST_MODE) set({ testMode: on });
      return { changed: true };
    },
    async removeTester(ref) {
      guard();
      await wait();
      headOnly();
      const t = settings.testers.find((x) => `demo${x.tgId}` === ref);
      if (!t) throw new ApiError(404, 'tester');
      if (t.source === 'render') throw new ApiError(409, 'render');
      settings = { ...settings, testers: settings.testers.filter((x) => x !== t) };
      logged('settings.tester', { on: false, target: t.name });
      return { ok: true };
    },
    async setTester(id, on) {
      guard();
      await wait();
      headOnly();
      const ids = chatsOf(id);
      if (!ids.length) throw new ApiError(409, 'not_linked');
      const rest = settings.testers.filter((t) => t.source === 'render' || !ids.includes(t.tgId));
      const added = on ? ids.filter((x) => !rest.some((t) => t.tgId === x)).map((tgId) => ({ tgId, source: 'bot' })) : [];
      settings = { ...settings, testers: [...rest, ...added] };
      logged('settings.tester', { on, ...(id.startsWith('t') ? { target: tgOnly.find((u) => u.id === id).name } : { patientId: id }) });
      return { ok: true };
    },
    async orders({ days = 7, q = '', delivery = '', page = 0 } = {}) {
      guard();
      await wait();
      if (![7, 30, 0].includes(days)) throw new ApiError(400, 'period');
      const from = days ? dayKey(now() - (days - 1) * DAY_MS) : '';
      const needle = q.trim().toLocaleLowerCase('uk');
      let digits = needle.replace(/\D/g, '');
      digits = digits.startsWith('380') ? digits.slice(3) : digits.startsWith('0') ? digits.slice(1) : digits;
      const found = shopOrders.filter((o) => dayKey(o.at) >= from && (!delivery || o.delivery === delivery) && (!needle
        || o.number.toLocaleLowerCase('uk').includes(needle) || o.name.toLocaleLowerCase('uk').includes(needle)
        || (digits.length >= 3 && o.phone.replace(/\D/g, '').includes(digits))));
      return {
        days, q, delivery, page, pageSize: ORDER_PAGE, total: found.length, ever: shopOrders.length,
        sum: found.reduce((s, o) => s + o.total, 0),
        rows: found.slice(page * ORDER_PAGE, (page + 1) * ORDER_PAGE).map(({ notes, notifiedAt, attempts, lines, ...row }) => row),
      };
    },
    async order(id) {
      guard();
      await wait();
      const o = shopOrders.find((x) => x.id === id);
      if (!o) throw new ApiError(404, 'order');
      return o;
    },
    async texts() {
      guard();
      await wait();
      textsAllowed();
      return botTexts;
    },
    async saveText(key, value, base) {
      guard();
      await wait();
      textsAllowed();
      const item = textOf(key, base);
      const { error } = checkText(item, value);
      if (error) throw new ApiError(422, { code: 'invalid', message: error });
      return { text: putText(item, { value: value.trim(), changed: value.trim() !== item.standard, changedAt: now(), changedBy: STAFF.find((x) => x.id === state.meId).name }), telegram: key.startsWith('BOT_') ? true : null };
    },
    async resetText(key, base) {
      guard();
      await wait();
      textsAllowed();
      const item = textOf(key, base);
      return { text: putText(item, { value: item.standard, changed: false, changedAt: null, changedBy: null }), telegram: key.startsWith('BOT_') ? true : null };
    },
    async endSession(id) {
      guard();
      await wait();
      if (state.role !== 'head') throw new ApiError(403, 'head');
      const target = audit.sessions.find((x) => x.id === id);
      if (target?.staffId === state.meId) throw new ApiError(409, 'own');
      if (!target) throw new ApiError(409, 'ended');
      audit = {
        sessions: audit.sessions.filter((x) => x !== target),
        rows: [{ id: nextId(), at: now(), staffId: state.meId, event: 'revoke', target: STAFF.find((x) => x.id === target.staffId).name }, ...audit.rows],
      };
      return { ok: true };
    },
    async linkRequests() {
      guard();
      await wait();
      return {
        requests: requests.map(({ tgId, ...r }) => ({
          ...r, dialogId: null,
          candidates: r.candidates.map((pid) => people.find((x) => x.id === pid)).filter(Boolean).map((c) => ({
            id: c.id, name: c.name, code: c.code, birthday: c.birthday, phones: c.phones, missing: c.missing,
            linked: c.chats.some((ch) => ch.tgId === tgId),
          })),
        })),
      };
    },
    async linkPatient(requestId, pid, relation) {
      guard();
      await wait();
      const r = requests.find((x) => x.id === requestId);
      if (!r) throw new ApiError(409, 'closed');
      if (!r.candidates.includes(pid)) throw new ApiError(404, 'patient');
      people = people.map((x) => (x.id === pid && !x.chats.some((c) => c.tgId === r.tgId) ? {
        ...x, chats: [...x.chats, { tgId: r.tgId, name: r.name, username: r.username, relation, blocked: false, dialogId: null }],
        consents: { ...x.consents, service: true },
      } : x));
      const done = r.candidates.length <= 1;
      if (done) requests = requests.filter((x) => x !== r);
      set({ linkRequests: requests.length });
      return { done };
    },
    async closeRequest(requestId, result) {
      guard();
      await wait();
      const r = requests.find((x) => x.id === requestId);
      if (!r) throw new ApiError(409, 'closed');
      if (result === 'rejected' && people.some((p) => r.candidates.includes(p.id) && p.chats.some((c) => c.tgId === r.tgId))) throw new ApiError(409, 'linked');
      requests = requests.filter((x) => x !== r);
      set({ linkRequests: requests.length });
      return { ok: true };
    },

    reconnect: () => set({ online: true }),
    view() {},
    async refreshCards() {
      guard();
      await wait();
      set({ staleCards: false, cardsUpdatedAt: now() });
    },

    // Лише для демо: подивитися стани, які в житті трапляються самі.
    demo: {
      delivered: () => delivery,
      reset: () => {
        days.clear();
        tasks = buildTasks(now());
        sources = buildSources(dayKey(now()));
        people = buildPatients(now());
        tgOnly = buildTgOnly();
        requests = buildLinkRequests(now());
        tags = [...DEMO_TAGS];
        audit = buildAudit(now());
        botTexts = buildTexts(now());
        settings = buildSettings(now());
        shopOrders = buildOrders(now());
        set(initial());
      },
      toggle: (key) => set({ [key]: !state[key] }),
      setRole: (role) => set({ role }),
      setStale: (on) => set({ staleCards: on, cardsUpdatedAt: now() - (on ? 45 : 3) * 60_000 }),
      setEmpty: (on) => {
        shopOrders = on ? [] : buildOrders(now()); // порожньо й у «Замовленнях»: як до переходу магазину на нового бота
        set({ dialogs: on ? [] : buildDialogs(now()) });
      },
      patientWrites(id, text = "Ой, а можна все ж на п'ятницю? Четвер не виходить.") {
        update(id, (d) => ({
          ...d, awaitingReply: true, unread: true, status: d.status === 'closed' ? (d.assigneeId ? 'in_work' : 'new') : d.status,
          items: [...d.items, ...(d.status === 'closed' ? [event('reopened')] : []), { id: nextId(), dir: 'in', at: now(), text }],
        }));
      },
      colleagueTakes(id, staffId = 4) {
        assign(id, staffId, 'taken', staffId);
      },
      newDialogs() {
        const base = buildDialogs(now()).slice(1, 4);
        const names = [['Зоряна Новенька', 'Чи є вільний час на завтра?'], ['Максим Черговий', 'Як підготуватися до візиту?'], ['Поліна Абстрактна', 'Передзвоніть мені, будь ласка']];
        set({
          dialogs: [...state.dialogs, ...base.map((d, i) => ({
            ...d, id: nextId(), patient: { ...d.patient, name: names[i][0], phones: [`+380 00 000 01 0${i}`] },
            items: [event('opened'), { id: nextId(), dir: 'in', at: now() + i, text: names[i][1] }],
          }))],
        });
      },
    },
  };
  return api;
}
