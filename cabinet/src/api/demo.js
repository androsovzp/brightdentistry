// Демо: ?demo — вигадана родина, без сервера й без входу. Стани через кому: ?demo=today,stale
//   today, two, far, none — найближчий візит; asked, confirmed — відповідь із бота; changed (час зміниться з наступним оновленням, до 30 с), stale (розклад застарів),
//   night, quiet (порожня розмова), adult (доньці 18), locked (клініка закрила картку доньки; з one — єдину картку), one (одна картка), new (картку не підключено), new,sent (запит передано), fail (дії не проходять)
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

const visit = (id, card, start, min, [doctor, specialty], status = 'planned') => ({ id, card, start, end: start + min * MIN, doctor, specialty, status });

const work = (name, price, extra = {}) => { const w = { name, tooth: null, qty: 1, price: price * 100, discount: 0, ...extra }; return { ...w, total: Math.round((w.price * w.qty * (100 - w.discount)) / 100) }; };
const stage = (name, state, text, works = [], extra = {}) => ({ name, state, text, time: null, later: null, works, total: works.length ? works.reduce((n, w) => n + w.total, 0) : null, ...extra });

// Вигаданий план Марії. plan2 — друга версія зі змінами, plan10 — десять етапів, planfree — жодної ціни, plandone — завершено,
// plancap — наркоз: не більше ніж; planorto — ціна лише на фіксацію, решта за візит чи за потреби
function demoPlans() {
  if (on('noplan')) return [];
  let stages = [
    stage('Обстеження', 'done', 'Лікар оглянув зуби, а знімок показав, як вони розташовані.', [work('Консультація', 500), work('КТ двох щелеп', 1000)]),
    stage('Брекет-система на верхній щелепі', 'now', "Брекети поступово переміщують зуби. Дуга з'єднує їх, а лігатури тримають дугу на місці.", [work('Брекет-система', 26000), work('Дуга', 400), work('Лігатури', 200)], { time: 'Орієнтовно 12–14 місяців' }),
    stage('Контрольні огляди', 'next', 'Лікар перевіряє, як рухаються зуби.', [work('Контрольний огляд', 900, { qty: 6 }), work('Професійна гігієна', 1200, { discount: 10 })]),
    stage('Імплант на місці зуба 36', 'next', 'Імплант — опора, яка замінює корінь зуба.', [], { later: 'Визначимо вартість після контрольного КТ' }),
    stage('Зняття брекетів і закріплення результату', 'next', 'Після зняття брекетів ставлять ретейнер — тонкий дротик, що не дає зубам зміститися.'),
  ];
  if (on('plan10')) stages = [...stages, ...stages.map((s) => ({ ...s, state: 'next', name: `${s.name}, друга щелепа` }))];
  if (on('planfree')) stages = stages.map((s) => ({ ...s, works: [], total: null }));
  if (on('plandone')) stages = stages.slice(0, 3).map((s) => ({ ...s, state: 'done' }));
  if (on('plancap')) stages = stages.slice(0, 3);
  if (on('planorto')) {
    stages = [...stages.slice(0, 2), { ...stages[2], cost: 'visits', total: null, works: stages[2].works.map((w) => ({ ...w, price: null, discount: 0, total: null })) },
      { ...stages[3], name: 'Консультація гнатолога', text: 'Лікар перевірить, як працює щелепний суглоб.', later: null, optional: true }, stages[4]];
  }
  stages = stages.map((s) => ({ cost: 'shown', optional: false, ...s }));
  const sum = (list) => { const known = list.filter((s) => s.total !== null); return known.length ? known.reduce((n, s) => n + s.total, 0) : null; };
  return [{
    id: 1, version: on('plan2') ? 2 : 1, at: at(-7, 12), title: 'Вирівнювання зубів та імплант', doctor: ORTHO[0], curator: 'Прикладна Анна',
    approvedBy: ORTHO[0], approvedAt: at(-8, 12), stages, cap: on('plancap'), basis: on('plancap') ? 'council' : 'consult', basisOn: '2026-12-20',
    total: sum(stages), done: sum(stages.filter((s) => s.state === 'done')), ahead: sum(stages.filter((s) => s.state !== 'done')),
    without: stages.flatMap((s, i) => (s.total === null && s.state !== 'done' ? [i + 1] : [])),
    changes: on('plan2') ? [{ kind: 'sum', stage: 3, name: 'Контрольні огляди', was: 558000, now: 648000 }, { kind: 'added', stage: 4, name: 'Імплант на місці зуба 36' }] : [],
  }];
}

export function createDemo() {
  const cards = on('new') ? [] : CARDS.slice(0, on('one') ? 1 : 3).map((c) => (on('adult') && c.id === 'b2' ? { id: c.id, name: c.name, first: c.first, initials: c.initials, child: true, age: 18, closed: true } : c));
  if (on('locked')) {
    const i = cards.length > 1 ? 1 : 0;
    const { id, name, first, initials, child, age } = cards[i];
    cards[i] = { id, name, first, initials, child, age, closed: true, reason: 'clinic' };
  }
  // care — розділ «Лікування»: у мами відкрито, у дітей ще ні
  if (on('care')) cards.filter((c) => !c.closed).forEach((c) => { const i = cards.indexOf(c); cards[i] = { ...c, care: c.id === 'a1' ? 'open' : 'locked' }; });
  const plans = { plans: demoPlans() };
  const mine = on('none') ? [] : on('today') ? [visit('1', 'a1', Math.max(at(0, 17, 30), Date.now() + 40 * MIN), 60, ORTHO, 'confirmed')]
    : [visit('1', 'a1', on('far') ? at(22, 11) : at(1, 14, 30), 60, ORTHO, on('confirmed') ? 'confirmed' : 'planned'), ...(on('two') ? [visit('2', 'a1', at(1, 16), 30, SURGEON)] : [])];
  if (on('asked') && mine[0]) mine[0].asked = 'move';
  let visits = [...mine, visit('3', 'b2', at(16, 10), 40, KIDS), visit('4', 'a1', at(30, 12), 30, SURGEON, 'cancelled')].filter((v) => cards.some((c) => c.id === v.card && !c.closed));
  let unread = on('quiet') ? 0 : 1;
  let overview = null;
  let opened = 0;
  const touch = () => { overview = null; };
  const messages = on('quiet') ? [] : [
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

  return {
    async overview() {
      await wait();
      opened += 1;
      if (on('changed') && opened === 2) { // друге оновлення: клініка перенесла візит на пів години
        visits = visits.map((v) => (v.id === '1' ? { ...v, start: v.start + 30 * MIN, end: v.end + 30 * MIN } : v));
        touch();
      }
      overview ||= {
        cards, visits, linkPending: on('sent'), updatedAt: Date.now() - (on('stale') ? 110 : 5) * MIN, stale: on('stale'),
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
    async plans() { await wait(); return plans; },
    calendarUrl: () => 'data:text/calendar,BEGIN:VCALENDAR%0AEND:VCALENDAR',
    async profile() { await wait(); return structuredClone(profile); },
    async endSession(id) { await act(); profile.sessions = profile.sessions.filter((s) => s.id !== id); },
    async messages() { await wait(); thread ||= { items: messages, more: messages.length > 0, open: !on('night'), nextOpen: 'завтра після 09:00' }; return thread; },
    async older() { await wait(); return { items: older, more: false }; },
    async seen() { if (unread) { unread = 0; touch(); } },
    async media() { throw new ApiError(404); },
  };
}
