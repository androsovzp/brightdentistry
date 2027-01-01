// Плани лікування для демо: ті самі правила, що й у backend/app/services/plans.py. Пацієнти й плани вигадані.
import { capProblem, maybe, planTotal, stageTotal, visible } from '../lib/plan.js';
import { ApiError } from './client.js';

const DAY = 86_400_000;
const work = (name, price, more = {}) => ({ name, tooth: '', qty: 1, price: price * 100, discount: 0, ...more });
const stage = (name, state, more = {}) => ({ name, state, text: '', time: '', optional: false, cost: 'shown', later: '', works: [], cc: null, ...more });
// Робота з ClinicCards: patch — що команда змінила в нашій копії
const linked = (ids, name, price, more = {}, patch = {}) => { const w = work(name, price, more); return { ...w, ...patch, cc: { ids, ...w } }; };
const row = (ids, name, price, more = {}) => ({ ids, ...work(name, price, more) });

const BRACES = {
  title: 'Вирівнювання зубів та імплант', doctor: 'Прикладний Олексій Іванович', curator: 'Ганна Тестова', cap: false, basis: 'consult', basis_on: '2026-11-12',
  stages: [
    stage('Обстеження', 'done', { text: 'Лікар оглянув зуби, а знімок показав, як вони розташовані.', works: [linked(['701'], 'Консультація', 500), linked(['702'], 'КТ 2 щелепи', 1000, {}, { name: 'КТ двох щелеп' })] }),
    stage('Брекет-система на верхній щелепі', 'now', { text: "Брекети поступово переміщують зуби. Дуга з'єднує їх, а лігатури тримають дугу на місці.", time: '10–12 місяців', works: [work('Брекет-система', 26000), work('Дуга', 400), work('Лігатури', 200)] }),
    stage('Контрольні огляди', 'next', { cc: '71', text: 'Лікар перевіряє, як рухаються зуби.', works: [linked(['711', '712', '713', '714', '715'], 'Контрольний огляд', 900, { qty: 5 })] }),
    stage('Зняття брекетів і закріплення результату', 'next', { text: 'Після зняття брекетів ставлять ретейнер — тонкий дротик, що не дає зубам зміститися.' }),
  ],
};
const CHANGED = {
  ...BRACES,
  stages: [
    ...BRACES.stages.slice(0, 2),
    { ...BRACES.stages[2], works: [linked(['711', '712', '713', '714', '715'], 'Контрольний огляд', 900, { qty: 5 }, { qty: 6 })] },
    stage('імпл 36?? після КТ, уточн.', 'next', { text: 'Імплант — опора, яка замінює корінь зуба.', later: 'Визначимо вартість після контрольного КТ' }),
    BRACES.stages[3],
  ],
};

// Плани в ClinicCards: їх лише читаємо. p1 — ціну огляду змінили й додали імплант; p3 — новий план; p5 — два плани
const day = (at) => new Date(at).toISOString().slice(0, 10);
const source = (now) => ({
  p1: {
    plans: [{ id: '70', title: 'План лікування', doctor: 'Прикладний Олексій Іванович', stages: [
      { id: '71', name: 'Орто контроль', at: now - 40 * DAY, works: [row(['711', '712', '713', '714', '715'], 'Контрольний огляд', 950, { qty: 5 })] },
      { id: '72', name: 'Імплантація', at: now - DAY, works: [row(['721'], 'Встановлення імпланта', 24000, { tooth: '36' }), row(['722'], 'Формувач ясен', 2500, { tooth: '36' })] },
    ] }],
    done: [
      { day: day(now - 20 * DAY), works: [row(['703'], 'Професійна гігієна', 1800)] },
      { day: day(now - 60 * DAY), works: [row(['701'], 'Консультація', 500), row(['702'], 'КТ 2 щелепи', 1000)] },
    ],
  },
  p3: {
    plans: [{ id: '30', title: 'План лікування', doctor: 'Прикладний Олексій Іванович', stages: [
      { id: '31', name: 'Терапія', at: now - 3 * DAY, works: [row(['311'], 'Лікування карієсу', 2200, { tooth: '26' }), row(['312'], 'Лікування карієсу', 2200, { tooth: '27' })] },
      { id: '32', name: 'Професійна гігієна', at: now - 3 * DAY, works: [row(['321'], 'Професійна гігієна', 2000, { discount: 10 })] },
    ] }],
    done: [{ day: day(now - 3 * DAY), works: [row(['301'], 'Консультація', 500)] }],
  },
  p5: {
    plans: [1, 2].map((n) => ({ id: `5${n}`, title: `План ${n}`, doctor: 'Прикладний Олексій Іванович', stages: [
      { id: `5${n}1`, name: n === 1 ? 'Коронка' : 'Вкладка', at: now - n * DAY, works: [row([`5${n}11`], n === 1 ? 'Керамічна коронка' : 'Керамічна вкладка', n === 1 ? 14000 : 9000, { tooth: '46' })] }] })),
    done: [],
  },
});

// Те саме порівняння, що й на сервері: етапи — за номером у ClinicCards, інакше за назвою
function keyed(stages) {
  const seen = {};
  return new Map(stages.map((s) => { const k = s.cc || s.name; seen[k] = (seen[k] || 0) + 1; return [`${k}#${seen[k]}`, s]; }));
}
function changes(old, body) {
  const [before, after] = [keyed(old.stages), keyed(body.stages)];
  const rest = (s) => { const [{ state, optional, ...shown }] = visible({ stages: [s] }).stages; return JSON.stringify(shown); };
  return [
    ...[...after].flatMap(([key, s], i) => {
      const was = before.get(key);
      const row = { stage: i + 1, name: s.name };
      if (!was) return [{ kind: 'added', ...row }];
      if (stageTotal(was) !== stageTotal(s)) return [{ kind: 'sum', ...row, was: stageTotal(was), now: stageTotal(s), cost: s.cost }];
      if (rest(was) !== rest(s)) return [{ kind: 'text', ...row }];
      if (was.state !== s.state) return [{ kind: 'state', ...row, state: s.state }];
      return maybe(was) === maybe(s) ? [] : [{ kind: 'optional', ...row, optional: maybe(s) }];
    }),
    ...[...before].filter(([key]) => !after.has(key)).map(([, s]) => ({ kind: 'removed', name: s.name })),
  ];
}

function statusOf(p) {
  if (p.approved) return 'approved';
  if (p.submitted) return 'waiting';
  if (p.hidden) return 'hidden';
  if (p.version) return p.publishedRev === p.rev ? 'published' : 'changed';
  return 'draft';
}

export function createPlans({ now, nextId, me, readers, logged }) {
  const base = { rev: 1, version: null, publishedRev: null, published: null, publishedAt: null, submitted: false, approved: null, hidden: false, updatedBy: 'Ганна Тестова' };
  let plans = [
    { ...base, id: 1, patient: 'p1', body: CHANGED, rev: 2, version: 1, publishedRev: 1, published: BRACES, publishedAt: now() - 40 * DAY, updatedAt: now() - DAY },
    { ...base, id: 2, patient: 'p2', body: { ...BRACES, title: 'Брекет-система' }, updatedAt: now() - 2 * DAY, submitted: true },
    { ...base, id: 3, patient: 'p4', body: BRACES, version: 1, publishedRev: 1, published: BRACES, publishedAt: now() - 5 * DAY, updatedAt: now() - 5 * DAY },
  ];
  const ceiling = (p) => (p.published?.cap ? planTotal(p.published).total : null);
  const find = (patient, id) => {
    const p = plans.find((x) => x.id === Number(id) && x.patient === patient);
    if (!p) throw new ApiError(404, 'plan');
    return p;
  };
  const fresh = (patient, id, rev) => {
    const p = find(patient, id);
    if (p.rev !== rev) throw new ApiError(409, 'edited');
    return p;
  };
  const row = (p) => ({ id: p.id, title: p.body.title, status: statusOf(p), version: p.version, updatedAt: p.updatedAt });
  const details = (p) => {
    return structuredClone({
      ...row(p), rev: p.rev, body: p.body, ceiling: ceiling(p), summary: { ...planTotal(p.body), stages: p.body.stages.map(stageTotal) }, updatedBy: p.updatedBy,
      approved: p.approved, changes: p.published ? changes(p.published, p.body) : [], publishedAt: p.publishedAt, readers: readers(p.patient),
    });
  };
  const put = (p, patch, action) => {
    const next = { ...p, ...patch };
    plans = plans.some((x) => x.id === p.id) ? plans.map((x) => (x.id === p.id ? next : x)) : [next, ...plans];
    logged('patient', { action, patientId: p.patient });
    return details(next);
  };
  const filled = (p) => {
    if (!p.body.stages.length) throw new ApiError(409, 'empty');
    if (capProblem(p.body, ceiling(p))) throw new ApiError(409, !p.body.cap ? 'cap_off' : planTotal(p.body).total > ceiling(p) && ceiling(p) !== null ? 'cap_over' : 'cap_open');
  };
  return {
    list: (patient) => plans.filter((p) => p.patient === patient).map(row),
    get: (patient, id) => details(find(patient, id)),
    source(patient) {
      logged('patient', { action: 'plan_source', patientId: patient });
      return structuredClone({ at: now(), ...(source(now())[patient] || { plans: [], done: [] }) });
    },
    create: (patient, body) => put({ ...base, id: nextId(), patient, body, updatedAt: now(), updatedBy: me() }, {}, 'plan_save'),
    save(patient, id, rev, body) {
      const p = fresh(patient, id, rev);
      if (JSON.stringify(p.body) === JSON.stringify(body)) return details(p);
      if (JSON.stringify(visible(p.body)) === JSON.stringify(visible(body))) return put(p, { body }, 'plan_save'); // лише звірка: погодження лишається
      return put(p, { body, rev: rev + 1, updatedAt: now(), updatedBy: me(), submitted: false, approved: null }, 'plan_save');
    },
    submit(patient, id, rev) {
      const p = fresh(patient, id, rev);
      filled(p);
      return put(p, { submitted: true }, 'plan_submit');
    },
    approve(patient, id, rev, doctor) {
      const p = fresh(patient, id, rev);
      filled(p);
      if (p.publishedRev === p.rev && !p.hidden) throw new ApiError(409, 'published');
      return put(p, { approved: { doctor, at: now(), by: me() } }, 'plan_approve');
    },
    publish(patient, id, rev) {
      const p = fresh(patient, id, rev);
      if (!p.approved) throw new ApiError(409, 'approve');
      const done = { version: (p.version || 0) + 1, publishedRev: rev, published: p.body, publishedAt: now(), hidden: false, submitted: false, approved: null };
      return { ...put(p, done, 'plan_publish'), sent: readers(patient).length };
    },
    hide: (patient, id) => put(find(patient, id), { hidden: true, submitted: false, approved: null }, 'plan_hide'),
  };
}
