// Демо-сервер: тримає вигадані розмови в пам'яті й поводиться як майбутній бекенд.
// Екрани знають лише про методи нижче (перелік — у panel/README.md), тож замінити його на справжній можна без змін в екранах.
import { ApiError, OfflineError } from './client.js';
import { buildCalls, buildDialogs, buildStats, buildTasks, ME, nextId, SOURCES, STAFF } from './demoData.js';
import { rangeError } from '../lib/stats.js';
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

const kindOf = (file) => (/^image\/(jpeg|png|webp)$/.test(file.type) ? 'photo' : file.type === 'video/mp4' ? 'video' : 'document');

const DAY_MS = 86_400_000;
const CALLING_MS = 3 * 60_000;

export function createDemoServer({ now = () => Date.now(), latency = 600 } = {}) {
  const listeners = new Set();
  const days = new Map(); // день → рядки «Дзвінків», змінені в демо
  let tasks = buildTasks(now());
  const tomorrow = () => dayKey(now() + DAY_MS);
  const rowsOf = (key) => {
    if (!days.has(key)) days.set(key, buildCalls(key));
    return days.get(key);
  };
  const callsLeft = () => rowsOf(tomorrow()).filter((r) => r.kind === 'todo').length;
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
        set(initial());
      },
      toggle: (key) => set({ [key]: !state[key] }),
      setRole: (role) => set({ role }),
      setStale: (on) => set({ staleCards: on, cardsUpdatedAt: now() - (on ? 45 : 3) * 60_000 }),
      setEmpty: (on) => set({ dialogs: on ? [] : buildDialogs(now()) }),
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
