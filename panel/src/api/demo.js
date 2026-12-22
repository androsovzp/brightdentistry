// Демо-сервер: тримає вигадані розмови в пам'яті й поводиться як майбутній бекенд.
// Екрани знають лише про методи нижче (перелік — у panel/README.md), тож замінити його на справжній можна без змін в екранах.
import { OfflineError } from './client.js';
import { buildDialogs, ME, nextId, SOURCES, STAFF } from './demoData.js';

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

export function createDemoServer({ now = () => Date.now(), latency = 600 } = {}) {
  const listeners = new Set();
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
    reconnect: () => set({ online: true }),
    async refreshCards() {
      guard();
      await wait();
      set({ staleCards: false, cardsUpdatedAt: now() });
    },

    // Лише для демо: подивитися стани, які в житті трапляються самі.
    demo: {
      delivered: () => delivery,
      reset: () => set(initial()),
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
