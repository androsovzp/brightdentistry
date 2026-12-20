// Демо-сервер: тримає вигадані розмови в пам'яті й поводиться як майбутній бекенд.
// Екрани знають лише про методи нижче (перелік — у panel/README.md), тож замінити його на справжній можна без змін в екранах.
import { buildDialogs, ME, nextId, SOURCES, STAFF } from './demoData.js';

export class OfflineError extends Error {
  constructor() {
    super("немає зв'язку");
    this.name = 'OfflineError';
  }
}

export function createDemoServer({ now = () => Date.now(), latency = 600 } = {}) {
  const listeners = new Set();
  let delivery = Promise.resolve();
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
    async setSource(id, source) {
      guard();
      update(id, (d) => ({ ...d, source }));
    },
    // Відповідь у нічийній розмові бере її на вас — так само, як у боті.
    // Проміс завершується, коли сервер прийняв текст; результат доставки приходить пізніше зі станом.
    async reply(id, text) {
      guard();
      const msg = { id: nextId(), dir: 'out', at: now(), text, staffId: state.meId, delivery: 'sending' };
      update(id, (d) => ({
        ...d, status: 'in_work', assigneeId: d.assigneeId || state.meId, unread: false,
        items: [...d.items, ...(d.assigneeId ? [] : [event('taken', state.meId, { toId: state.meId })]), msg],
      }));
      delivery = wait().then(() => {
        const blocked = get(id)?.patient.blocked;
        update(id, (d) => ({
          ...d, awaitingReply: blocked ? d.awaitingReply : d.items.some((i) => i.dir === 'in' && i.at > msg.at),
          items: d.items.map((i) => (i.id === msg.id ? { ...i, delivery: blocked ? 'failed' : 'ok', error: blocked ? 'пацієнт заблокував бота' : undefined } : i)),
        }));
      });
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
