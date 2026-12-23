// Демо: ?demo — вигадана родина, без сервера й без входу. Стани через кому: ?demo=today,stale
//   today, two, far, none — найближчий візит; stale, off (розклад не відповідає), changed (час зміниться при підтвердженні),
//   night, quiet (порожня розмова), adult (доньці 18), one (одна картка), new (картку не підключено), fail (дії не проходять)
import { ApiError } from './client.js';
import { parts } from '../lib/time.js';

const MIN = 60_000;
const DAY = 86_400_000;
const flags = new Set((new URLSearchParams(window.location.search).get('demo') || '').split(','));
const on = (name) => flags.has(name);

// Дата через days днів о h:m за Києвом
function at(days, h, m = 0) {
  const p = parts(Date.now() + days * DAY);
  const guess = Date.UTC(p.y, p.m, p.d, h, m);
  const shown = parts(guess);
  const [sh, sm] = shown.time.split(':').map(Number);
  return guess - ((shown.n - Date.UTC(p.y, p.m, p.d) / DAY) * 1440 + (sh - h) * 60 + (sm - m)) * MIN;
}
const wait = (ms = 250) => new Promise((r) => { setTimeout(r, ms); });

const ORTHO = ['Зразкова Олена Ігорівна', 'лікар-ортодонт'];
const SURGEON = ['Тестовий Андрій Петрович', 'хірург-стоматолог'];
const KIDS = ['Макетна Ірина Павлівна', 'дитячий стоматолог'];

const CARDS = [
  { id: 'a1', name: 'Марія Вигадана', first: 'Марія', initials: 'МВ', child: false, age: null, closed: false, code: '00101', phone: '+380 00 000 00 01', birthday: '14.03.1992', history: true },
  { id: 'b2', name: 'Софія Вигадана', first: 'Софія', initials: 'СВ', child: true, age: 9, closed: false, code: '00102', phone: '+380 00 000 00 01', birthday: '02.06.2017', history: true },
  { id: 'c3', name: 'Максиміліан-Олександр Вигаданий-Довгопрізвищенко', first: 'Максиміліан-Олександр', initials: 'МВ', child: true, age: 5, closed: false, code: '00103', phone: '+380 00 000 00 01', birthday: '21.09.2021', history: false },
];

let nextId = 100;
const visit = (id, card, start, min, [doctor, specialty], status = 'planned') => {
  const confirmFrom = start - 2 * DAY;
  const ahead = start > Date.now();
  return { id, card, start, end: start + min * MIN, doctor, specialty, status, seen: `s${nextId++}`, confirmFrom, canAsk: ahead && status === 'planned', canConfirm: ahead && status === 'planned' && confirmFrom <= Date.now() };
};

export function createDemo() {
  let cards = CARDS.slice(0, on('one') ? 1 : 3).map((c) => (on('adult') && c.id === 'b2' ? { id: c.id, name: c.name, first: c.first, initials: c.initials, child: true, age: 18, closed: true } : c));
  if (on('new')) cards = [];
  const mine = on('none') ? [] : on('today') ? [visit('1', 'a1', Math.max(at(0, 17, 30), Date.now() + 40 * MIN), 60, ORTHO, 'confirmed')]
    : [visit('1', 'a1', on('far') ? at(22, 11) : at(1, 14, 30), 60, ORTHO), ...(on('two') ? [visit('2', 'a1', at(1, 16), 30, SURGEON)] : [])];
  let visits = [...mine, visit('3', 'b2', at(16, 10), 40, KIDS), visit('4', 'a1', at(30, 12), 30, SURGEON, 'cancelled')].filter((v) => cards.some((c) => c.id === v.card && !c.closed));
  let linkPending = false;
  let unread = on('quiet') ? 0 : 1;
  let overview = null;
  const touch = () => { overview = null; };
  let messages = on('quiet') ? [] : [
    { id: 1, mine: true, at: at(-1, 18, 40), text: "Доброго дня. Чи можна прийти в п'ятницю на 15 хвилин раніше?" },
    { id: 2, mine: false, at: Date.now() - 35 * MIN, text: 'Доброго дня, Маріє. Так, приходьте о 14:15.' },
  ];
  let thread = null;
  const older = Array.from({ length: 6 }, (_, i) => ({ id: i - 10, mine: i % 2 === 0, at: at(-30 + i, 12), text: i % 2 ? 'Так, чекаємо на вас.' : `Запитання ${i / 2 + 1}` }));
  const profile = {
    consents: { service: { on: true, at: at(-51, 12) }, marketing: { on: false, at: at(-13, 12) } },
    sessions: [{ id: 1, device: 'Telegram · Android', seenAt: Date.now(), current: true }, { id: 2, device: 'Chrome · Windows', seenAt: at(-3, 12), current: false }],
  };
  const act = async () => { await wait(500); if (on('fail')) throw new ApiError(0, 'net'); };
  const change = (id, patch) => { visits = visits.map((v) => (v.id === id ? { ...v, ...patch } : v)); touch(); };
  const say = (text, media) => { messages = [...messages, { id: nextId++, mine: true, at: Date.now(), text, ...(media && { media }) }]; thread = null; };

  return {
    async overview() {
      await wait();
      overview ||= {
        cards, visits, linkPending, phoneKnown: !on('nophone'), callPhone: on('nophone') ? null : '+380 00 000 00 01', updatedAt: Date.now() - (on('stale') ? 110 : 5) * MIN, stale: on('stale'),
        clinic: { name: 'Bright', phone: '+380 73 276 26 27', address: 'Вінниця, вул. Івана Богуна, 2', route: 'https://maps.google.com/', hours: ['пн–пт 09:00–19:00', 'сб–нд 09:00–16:00'],
          open: !on('night'), today: on('night') ? 'Зараз зачинено. Відкриємо завтра о 09:00' : 'Працюємо сьогодні до 19:00', nextOpen: 'завтра о 09:00' },
        unread, replyAt: unread ? messages.findLast((m) => !m.mine).at : null };
      return overview;
    },
    view() {},
    async past(card, before) {
      await wait();
      if (card === 'c3') return { visits: [], more: false, history: false };
      const row = (id, days, h, status) => ({ id: `p${card}${id}`, card, start: at(days, h), end: at(days, h) + 40 * MIN, doctor: ORTHO[0], specialty: ORTHO[1], status });
      return before ? { visits: [row(5, -420, 10, 'done'), row(6, -470, 15, 'missed')], more: false, history: true }
        : { visits: [row(1, -9, 12, 'moved'), row(2, -37, 11, 'done'), row(3, -51, 9, 'done'), row(4, -390, 9, 'done')], more: true, history: true };
    },
    async confirm(v) {
      await wait(500);
      if (on('off')) throw new ApiError(503, 'offline');
      if (on('fail')) throw new ApiError(0, 'net');
      if (on('changed') && v.start === at(1, 14, 30)) {
        change(v.id, { start: v.start + 30 * MIN, end: v.end + 30 * MIN, seen: 'new' });
        throw new ApiError(409, 'changed');
      }
      change(v.id, { status: 'confirmed', canConfirm: false });
    },
    async ask(v, { action, reason, days, part, comment }) {
      await act();
      change(v.id, { asked: { action, reason, days, part, comment }, canConfirm: false });
    },
    calendarUrl: () => 'data:text/calendar,BEGIN:VCALENDAR%0AEND:VCALENDAR',
    async doctors() { await wait(); return { doctors: [ORTHO, SURGEON, KIDS].map(([name, specialty], id) => ({ id, name, specialty })) }; },
    async book() { await act(); say('Запит на запис із кабінету.'); return { ok: true, offhours: on('night') ? 'Зараз клініка не працює. Відповімо завтра о 09:00.' : null }; },
    async profile() { await wait(); return structuredClone(profile); },
    async consent(kind, value) { await act(); profile.consents[kind] = { on: value, at: Date.now() }; },
    async detach(card) { await act(); cards = cards.filter((c) => c.id !== card); visits = visits.filter((v) => v.card !== card); touch(); },
    async link() { await act(); linkPending = true; touch(); },
    async askTeam({ text }) { await act(); say(text || 'Запит із кабінету.'); },
    async endSession(id) { await act(); profile.sessions = profile.sessions.filter((s) => s.id !== id); },
    async messages() { await wait(); thread ||= { items: messages, more: messages.length > 0, open: !on('night'), nextOpen: 'завтра після 09:00' }; return thread; },
    async older() { await wait(); return { items: older, more: false }; },
    async seen() { if (unread) { unread = 0; touch(); } },
    async sendMessage({ text, file }) { await wait(900); if (on('fail')) throw new ApiError(0, 'net'); say(text, file && { type: 'document', name: file.name, size: file.size, why: 'old' }); },
    async media() { throw new ApiError(404); },
  };
}
