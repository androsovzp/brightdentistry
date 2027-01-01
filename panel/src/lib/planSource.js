// Звірка плану з ClinicCards. ClinicCards — джерело істини, його ми лише читаємо; правки команди живуть тільки в нашій копії.
// source — відповідь /plan-source (backend/app/services/plan_source.py). work.cc — робота, як вона стояла там під час останньої звірки.
import { LIMITS, money, newStage, newWork, sourceOf, workForm } from './plan.js';

const FIELDS = ['name', 'tooth', 'qty', 'price', 'discount'];
const LABEL = { name: 'назва', tooth: 'зуб', qty: 'кількість', price: 'ціна', discount: 'знижка' };
const equal = (a, b) => FIELDS.every((f) => a[f] === b[f]);
const show = (f, v) => (f === 'price' ? money(v) : f === 'discount' ? `${v}%` : f === 'tooth' ? (v || 'не вказано') : f === 'name' ? `«${v}»` : String(v));
const net = (w) => (w.price * (100 - w.discount)) / 100; // ціна одиниці зі знижкою
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
export const worksCount = (n) => `${n} ${plural(n, 'робота', 'роботи', 'робіт')}`;
export const stagesCount = (n) => `${n} ${plural(n, 'етап', 'етапи', 'етапів')}`;

// Чим наша робота відрізняється від ClinicCards: [['price', 'ціна 500 грн'], …]
export const ownChanges = (w) => (w.cc ? FIELDS.filter((f) => w[f] !== w.cc[f]).map((f) => [f, `${LABEL[f]} ${show(f, w.cc[f])}`]) : []);

const dayFmt = new Intl.DateTimeFormat('uk-UA', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
export const dayText = (day) => dayFmt.format(Date.parse(`${day}T00:00:00Z`));
export const doneStage = (d) => ({ id: null, name: `Прийом ${dayText(d.day)}`, works: d.works });

// ── Чернетка з ClinicCards ──
export const workFrom = (w) => ({ ...newWork(), ...workForm(w), cc: sourceOf(w) });
export const stageFrom = (s) => ({ ...newStage(), name: s.name, cc: s.id, works: s.works.map(workFrom) });
export const formFrom = (plan, curator) => ({ title: plan.title, doctor: plan.doctor, curator, cap: false, basis: '', basis_on: '', stages: plan.stages.map(stageFrom), skipped: [] });

// Один план розумного розміру беремо одразу; з кількох вибирає людина
export const autoPlan = (source) => {
  const [plan, ...more] = source.plans;
  return plan && !more.length && plan.stages.length <= LIMITS.stages && plan.stages.every((s) => s.works.length <= LIMITS.works) ? plan : null;
};

const indexes = new WeakMap(); // одна відповідь — один розбір
function index(source) {
  if (!indexes.has(source)) indexes.set(source, build(source));
  return indexes.get(source);
}
function build(source) {
  const planned = new Map();
  const done = new Map();
  source.plans.forEach((p) => p.stages.forEach((s) => s.works.forEach((w) => w.ids.forEach((id) => planned.set(id, w)))));
  source.done.forEach((d) => d.works.forEach((w) => w.ids.forEach((id) => done.set(id, { ...w, day: d.day }))));
  return { planned, done };
}

// Що зараз стоїть у ClinicCards замість цієї роботи. Однакові позиції — одна робота; якщо їх зробили різними, робіт буде кілька
function current(cc, at) {
  const groups = [];
  for (const id of cc.ids) {
    const live = at.planned.get(id) || at.done.get(id);
    if (live) {
      // В акті ціна вже зі знижкою: та сама сума — отже, нічого не змінилося
      const same = !at.planned.has(id) && Math.abs(net(live) - net(cc)) < 100;
      const now = { name: live.name, tooth: live.tooth, price: same ? cc.price : live.price, discount: same ? cc.discount : live.discount };
      const group = groups.find((g) => ['name', 'tooth', 'price', 'discount'].every((f) => g[f] === now[f]));
      if (group) group.ids.push(id); else groups.push({ ids: [id], ...now });
    }
  }
  // Кількість: за позиціями; якщо жодна не зникла, лишаємо ту, що була (в одній позиції буває й кілька штук)
  return groups.map((g) => ({ ...g, qty: groups.length === 1 && g.ids.length === cc.ids.length ? cc.qty : Math.min(99, g.ids.length) }));
}

// День, коли в ClinicCards закрили актом усі позиції роботи; null — ще ні
export function doneDay(work, source) {
  if (!work.cc || !source) return null;
  const { done } = index(source);
  const days = work.cc.ids.map((id) => done.get(id)?.day);
  return days.every(Boolean) ? days.sort().at(-1) : null;
}

// Виконаний етап показує ціну як факт, тож усе в ньому має бути закрито актом
export const notActed = (body, source) => body.stages.flatMap((s, i) => (s.state === 'done' && s.cost === 'shown' && s.works.length
  && !s.works.every((w) => doneDay(w, source)) ? [`Етап ${i + 1}: позначено виконаним, але в ClinicCards не на всі роботи є акт`] : []));

/* Різниця між планом і ClinicCards. body — зміст плану (toBody), i та j — номер етапу й роботи:
   changed — у ClinicCards змінили; gone — там цієї роботи більше немає; done — усі роботи етапу вже в актах; added — нові етапи й роботи */
export function compare(body, source) {
  const at = index(source);
  const known = new Set(body.skipped);
  const out = [];
  body.stages.forEach((s, i) => {
    s.works.forEach((w, j) => {
      if (!w.cc) return;
      w.cc.ids.forEach((id) => known.add(id));
      const now = current(w.cc, at);
      if (!now.length) out.push({ kind: 'gone', i, j, name: w.name });
      else if (now.length > 1 || !equal(now[0], w.cc)) out.push({ kind: 'changed', i, j, name: w.name, was: w.cc, now });
    });
    if (s.state !== 'done' && s.works.length && s.works.every((w) => w.cc?.ids.every((id) => at.done.has(id)))) out.push({ kind: 'done', i, name: s.name });
  });
  source.plans.forEach((p) => p.stages.forEach((s) => {
    const works = s.works.map((w) => ({ w, ids: w.ids.filter((id) => !known.has(id)) })).filter((x) => x.ids.length)
      .map(({ w, ids }) => ({ ...w, ids, qty: ids.length === w.ids.length ? w.qty : ids.length }));
    if (works.length) out.push({ kind: 'added', stage: { ...s, works }, plan: source.plans.length > 1 ? p.title : null });
  }));
  return out;
}

export function diffText(d) {
  if (d.kind === 'gone') return `«${d.name}»: у ClinicCards цієї роботи більше немає`;
  if (d.kind === 'done') return `Етап ${d.i + 1} «${d.name}»: у ClinicCards усі роботи виконано`;
  if (d.kind === 'added') return `Етап «${d.stage.name}»${d.plan ? ` із «${d.plan}»` : ''}: ${worksCount(d.stage.works.length)}, яких немає в цьому плані`;
  if (d.now.length > 1) return `«${d.name}»: у ClinicCards тепер ${worksCount(d.now.length)} з різними умовами`;
  return `«${d.name}»: у ClinicCards тепер ${FIELDS.filter((f) => d.now[0][f] !== d.was[f]).map((f) => `${LABEL[f]} ${show(f, d.now[0][f])}`).join(', ')}`;
}

// ── Дії над формою. Кожна повертає нову форму ──
const setWorks = (form, i, fn) => ({ ...form, stages: form.stages.map((s, n) => (n === i ? { ...s, works: fn(s.works) } : s)) });

// Узяти нове з ClinicCards. Поля, які команда змінила сама, лишаються нашими
export const takeChange = (form, body, d) => setWorks(form, d.i, (works) => works.flatMap((w, j) => {
  if (j !== d.j) return [w];
  const ours = body.stages[d.i].works[j];
  const mine = d.now.length === 1 ? ownChanges(ours).map(([f]) => f) : ownChanges(ours).map(([f]) => f).filter((f) => f !== 'qty');
  return d.now.map((fresh, n) => {
    const next = workFrom(fresh);
    mine.forEach((f) => { next[f] = w[f]; });
    return { ...next, key: n ? next.key : w.key };
  });
}));

// Лишити наше: запам'ятовуємо, що нове значення бачили. Різницю далі видно біля роботи
export const keepOurs = (form, d) => setWorks(form, d.i, (works) => works.map((w, j) => (j === d.j ? { ...w, cc: sourceOf(d.now[0]) } : w)));

export function dropWork(form, i, j) {
  const { cc } = form.stages[i].works[j];
  const next = setWorks(form, i, (works) => works.filter((_, n) => n !== j));
  return cc ? skip(next, cc.ids) : next;
}
export const dropStage = (form, i) => skip({ ...form, stages: form.stages.filter((_, n) => n !== i) }, form.stages[i].works.flatMap((w) => w.cc?.ids || []));

// Зникла з ClinicCards, але в плані потрібна: далі це наша робота, без зв'язку з ClinicCards
export const unlink = (form, i, j) => setWorks(form, i, (works) => works.map((w, n) => (n === j ? { ...w, cc: null } : w)));

export const skip = (form, ids) => ({ ...form, skipped: [...new Set([...form.skipped, ...ids])] });
export const idsOf = (works) => works.flatMap((w) => w.ids);

// Повернути значення з ClinicCards в усі поля роботи
export const resetWork = (form, i, j) => setWorks(form, i, (works) => works.map((w, n) => (n === j ? { ...w, ...workForm(w.cc) } : w)));

const blank = (s) => !s.name && !s.text && !s.works.length && !s.cc; // порожній етап, з якого починається новий план

// Нові роботи — у свій етап, якщо він у плані є; інакше новим етапом
export function addStage(was, stage, state = 'next') {
  const form = { ...was, stages: was.stages.filter((s) => !blank(s)) };
  const ids = new Set(idsOf(stage.works));
  const skipped = form.skipped.filter((id) => !ids.has(id));
  const at = stage.id ? form.stages.findIndex((s) => s.cc === stage.id) : -1;
  if (at >= 0) return { ...setWorks(form, at, (works) => [...works, ...stage.works.map(workFrom)]), skipped };
  const fresh = { ...stageFrom({ ...stage, id: stage.id || null }), state };
  if (state !== 'done') return { ...form, skipped, stages: [...form.stages, fresh] };
  const before = form.stages.findIndex((s) => s.state !== 'done'); // виконане — перед тим, що попереду
  const stages = [...form.stages];
  stages.splice(before < 0 ? stages.length : before, 0, fresh);
  return { ...form, skipped, stages };
}

// Скільки робіт може вміститися: сервер більше не прийме
export const fits = (form, stage) => {
  const at = stage.id ? form.stages.find((s) => s.cc === stage.id) : null;
  return at ? at.works.length + stage.works.length <= LIMITS.works : form.stages.length < LIMITS.stages && stage.works.length <= LIMITS.works;
};

// Виконані роботи, яких ще немає в плані: за днями, найновіші перші
export function doneLeft(body, source) {
  const used = new Set(body.stages.flatMap((s) => s.works.flatMap((w) => w.cc?.ids || [])));
  return source.done.map((d) => ({ ...d, works: d.works.filter((w) => !w.ids.some((id) => used.has(id))) })).filter((d) => d.works.length);
}

// Запланованих робіт, які вирішили не показувати
export const skippedLeft = (body, source) => {
  const skipped = new Set(body.skipped);
  return source.plans.flatMap((p) => p.stages.map((s) => ({ ...s, works: s.works.filter((w) => w.ids.every((id) => skipped.has(id))) }))).filter((s) => s.works.length);
};
