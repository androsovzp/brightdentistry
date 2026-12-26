// Плани лікування для демо: ті самі правила, що й у backend/app/services/plans.py. Пацієнти й плани вигадані.
import { planTotal, stageTotal } from '../lib/plan.js';
import { ApiError } from './client.js';

const DAY = 86_400_000;
const work = (name, price, more = {}) => ({ name, tooth: '', qty: 1, price: price * 100, discount: 0, ...more });
const stage = (name, state, more = {}) => ({ name, state, text: '', time: '', later: '', works: [], ...more });

const BRACES = {
  title: 'Вирівнювання зубів та імплант', doctor: 'Прикладний Олексій Іванович', curator: 'Ганна Тестова',
  stages: [
    stage('Обстеження', 'done', { text: 'Лікар оглянув зуби, а знімок показав, як вони розташовані.', works: [work('Консультація', 500), work('КТ двох щелеп', 1000)] }),
    stage('Брекет-система на верхній щелепі', 'now', { text: "Брекети поступово переміщують зуби. Дуга з'єднує їх, а лігатури тримають дугу на місці.", time: '10–12 місяців', works: [work('Брекет-система', 26000), work('Дуга', 400), work('Лігатури', 200)] }),
    stage('Контрольні огляди', 'next', { text: 'Лікар перевіряє, як рухаються зуби.', works: [work('Контрольний огляд', 900, { qty: 5 })] }),
    stage('Зняття брекетів і закріплення результату', 'next', { text: 'Після зняття брекетів ставлять ретейнер — тонкий дротик, що не дає зубам зміститися.' }),
  ],
};
const CHANGED = {
  ...BRACES,
  stages: [
    ...BRACES.stages.slice(0, 2),
    { ...BRACES.stages[2], works: [work('Контрольний огляд', 900, { qty: 6 })] },
    stage('імпл 36?? після КТ, уточн.', 'next', { text: 'Імплант — опора, яка замінює корінь зуба.', later: 'Визначимо вартість після контрольного КТ' }),
    BRACES.stages[3],
  ],
};

// Те саме порівняння, що й на сервері: етапи — за назвою
function changes(old, body) {
  const before = new Map(old.stages.map((s) => [s.name, s]));
  const after = new Set(body.stages.map((s) => s.name));
  const rest = ({ state, ...s }) => JSON.stringify(s);
  return [
    ...body.stages.flatMap((s, i) => {
      const was = before.get(s.name);
      const row = { stage: i + 1, name: s.name };
      if (!was) return [{ kind: 'added', ...row }];
      if (stageTotal(was) !== stageTotal(s)) return [{ kind: 'sum', ...row, was: stageTotal(was), now: stageTotal(s) }];
      if (rest(was) !== rest(s)) return [{ kind: 'text', ...row }];
      return was.state === s.state ? [] : [{ kind: 'state', ...row, state: s.state }];
    }),
    ...old.stages.filter((s) => !after.has(s.name)).map((s) => ({ kind: 'removed', name: s.name })),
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
    const { total, without } = planTotal(p.body);
    return structuredClone({
      ...row(p), rev: p.rev, body: p.body, summary: { total, without, stages: p.body.stages.map(stageTotal) }, updatedBy: p.updatedBy,
      approved: p.approved, changes: p.published ? changes(p.published, p.body) : [], publishedAt: p.publishedAt, readers: readers(p.patient),
    });
  };
  const put = (p, patch, action) => {
    const next = { ...p, ...patch };
    plans = plans.some((x) => x.id === p.id) ? plans.map((x) => (x.id === p.id ? next : x)) : [next, ...plans];
    logged('patient', { action, patientId: p.patient });
    return details(next);
  };
  const filled = (p) => { if (!p.body.stages.length) throw new ApiError(409, 'empty'); };
  return {
    list: (patient) => plans.filter((p) => p.patient === patient).map(row),
    get: (patient, id) => details(find(patient, id)),
    create: (patient, body) => put({ ...base, id: nextId(), patient, body, updatedAt: now(), updatedBy: me() }, {}, 'plan_save'),
    save(patient, id, rev, body) {
      const p = fresh(patient, id, rev);
      if (JSON.stringify(p.body) === JSON.stringify(body)) return details(p);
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
