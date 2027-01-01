// План лікування в картці пацієнта: форма редактора, суми, попередження. Правила сервера — backend/app/services/plans.py.
import { formatMoment } from './time.js';

const NBSP = '\u00A0';
export const LIMITS = { title: 120, doctor: 128, curator: 128, stages: 20, name: 120, text: 600, time: 80, later: 200, works: 80, work: 160, tooth: 24, sum: 100_000_000 };
export const STAGE_STATES = [['next', 'Попереду'], ['now', 'Триває'], ['done', 'Виконано']];
export const STAGE_STATE = Object.fromEntries(STAGE_STATES);
export const LATER = 'Визначимо вартість на цьому етапі';
export const PER_VISIT = 'Кожен візит оплачується окремо, після проведення';
// Ціну показуємо лише там, де лікар може її назвати
export const COSTS = [['shown', 'Показати'], ['later', 'Визначимо пізніше'], ['visits', 'Оплата за візит']];
export const BASES = [['', 'Не вказано'], ['consult', 'Консультація'], ['council', 'Консиліум']];
export const laterText = (s) => s.later || (s.cost === 'visits' ? PER_VISIT : LATER);

// Статус плану: тон бейджа, назва і що робити далі
export const PLAN_STATUS = {
  draft: { tone: 'status-progress', label: 'Чернетка', hint: 'Пацієнт її не бачить. Коли все готово, передайте план лікарю.' },
  waiting: { tone: 'status-waiting', label: 'Чекає на погодження', hint: 'Коли лікар перевірить план, запишіть погодження.' },
  approved: { tone: 'status-new', label: 'Погоджено', hint: 'Можна публікувати. Будь-яка правка скасує погодження.' },
  published: { tone: 'status-success', label: 'Опубліковано', hint: 'Пацієнт бачить саме цей текст.' },
  changed: { tone: 'status-attention', label: 'Є зміни', hint: 'Пацієнт бачить попередню версію. Зміни він побачить після погодження лікаря й публікації.' },
  hidden: { tone: 'status-done', label: 'Приховано', hint: 'У кабінеті плану не видно. Щоб показати знову, потрібні погодження лікаря й публікація.' },
};

// Копійки → «33 500 грн», «12,50 грн»
export function money(kop) {
  const rest = kop % 100;
  return `${String(Math.trunc(kop / 100)).replace(/\B(?=(\d{3})+$)/g, NBSP)}${rest ? `,${String(rest).padStart(2, '0')}` : ''}${NBSP}грн`;
}

// «1 500,50» → 150050; null — не ціна
export function parseMoney(raw) {
  const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(String(raw).replace(/[\s\u00A0]/g, ''));
  if (!m) return null;
  const kop = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
  return kop <= LIMITS.sum ? kop : null;
}
const priceText = (kop) => `${Math.trunc(kop / 100)}${kop % 100 ? `,${String(kop % 100).padStart(2, '0')}` : ''}`;
const whole = (raw, min, max) => (/^\d{1,3}$/.test(String(raw).trim()) && Number(raw) >= min && Number(raw) <= max ? Number(raw) : null);

// ── Форма: числа тут рядками, бо поле буває порожнім. key — лише для React ──
let lastKey = 0;
const key = () => { lastKey += 1; return lastKey; };
// cc — робота чи етап у ClinicCards (lib/planSource.js); null — дописали в нас
export const newWork = () => ({ key: key(), name: '', tooth: '', qty: '1', price: '', discount: '', cc: null });
export const newStage = (state = 'next') => ({ key: key(), name: '', state, text: '', time: '', optional: false, cost: 'shown', later: '', works: [], cc: null });
export const emptyForm = (curator = '') => ({ title: '', doctor: '', curator, cap: false, basis: '', basis_on: '', stages: [newStage()], skipped: [] });
export const workForm = (w) => ({ name: w.name, tooth: w.tooth, qty: String(w.qty), price: w.price === null ? '' : priceText(w.price), discount: w.discount ? String(w.discount) : '' });

// Порядок полів — завжди той самий: форму порівнюємо із збереженим як текст, а сервер віддає їх у своєму порядку
export const sourceOf = ({ ids, name, tooth, qty, price, discount }) => ({ ids, name, tooth, qty, price, discount });

export const toForm = (body) => ({
  title: body.title, doctor: body.doctor, curator: body.curator, skipped: body.skipped || [],
  cap: Boolean(body.cap), basis: body.basis || '', basis_on: body.basis_on || '',
  stages: body.stages.map((s) => ({
    key: key(), name: s.name, state: s.state, text: s.text, time: s.time, optional: Boolean(s.optional), cost: s.cost || 'shown', later: s.later, cc: s.cc || null,
    works: s.works.map((w) => ({ key: key(), ...workForm(w), cc: w.cc ? sourceOf(w.cc) : null })),
  })),
});

export function workOf(w) {
  const price = parseMoney(w.price);
  const qty = whole(w.qty, 1, 99);
  const discount = String(w.discount).trim() === '' ? 0 : whole(w.discount, 0, 100);
  return { name: w.name.trim(), tooth: w.tooth.trim(), qty, price, discount, cc: w.cc };
}

export const toBody = (form) => ({
  title: form.title.trim(), doctor: form.doctor.trim(), curator: form.curator.trim(), skipped: form.skipped,
  cap: form.cap, basis: form.basis || null, basis_on: (form.basis && form.basis_on) || null,
  stages: form.stages.map((s) => ({
    name: s.name.trim(), state: s.state, text: s.text.trim(), time: s.time.trim(), optional: s.optional, cost: s.cost, later: s.later.trim(), cc: s.cc,
    works: s.works.map(workOf).map((w) => (s.cost === 'shown' ? w : { ...w, discount: w.discount ?? 0 })), // полів ціни не видно, тож і помилок у них немає
  })),
});

// Те, що читає пацієнт і погоджує лікар: без зв'язку з ClinicCards і прихованих цін (як visible() на сервері)
export const maybe = (s) => Boolean(s.optional) && s.state === 'next';
export const visible = ({ skipped, ...body }) => ({ ...body, stages: body.stages.map(({ cc, ...s }) => ({
  ...s, optional: maybe(s), works: s.works.map(({ cc: _, ...w }) => (s.cost === 'shown' ? w : { ...w, price: null, discount: 0 })),
})) });

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Те саме округлення, що й на сервері; null — чогось бракує
export const workTotal = (w) => ([w.price, w.qty, w.discount].includes(null) ? null : Math.floor((w.price * w.qty * (100 - w.discount) + 50) / 100));
export const stageTotal = (s) => (s.works.length && s.cost === 'shown' ? s.works.reduce((sum, w) => sum + (workTotal(w) ?? 0), 0) : null);

// done — вже виконане, ahead — орієнтовно попереду
export function planTotal(body) {
  const sum = (stages) => { const known = stages.map(stageTotal).filter((t) => t !== null); return known.length ? known.reduce((a, b) => a + b, 0) : null; };
  return {
    total: sum(body.stages), done: sum(body.stages.filter((s) => s.state === 'done')), ahead: sum(body.stages.filter((s) => s.state !== 'done')),
    without: body.stages.flatMap((s, i) => (stageTotal(s) === null && s.state !== 'done' ? [i + 1] : [])),
  };
}

// План із межею ціни: чому його ще не можна погодити. ceiling — сума опублікованої версії, яку вже пообіцяли. Ті самі правила на сервері
export function capProblem(body, ceiling) {
  if (ceiling !== null && !body.cap) return `Пацієнтові вже пообіцяли не більше ніж ${money(ceiling)}: поверніть позначку «Ціна не зросте».`;
  if (!body.cap) return null;
  const open = body.stages.flatMap((s, i) => (stageTotal(s) === null ? [i + 1] : []));
  if (open.length) return `Ціна не зросте, тож сума потрібна в кожному етапі. Без суми: ${open.join(', ')}. Якщо обсяг невідомий, рахуйте за найскладнішим варіантом.`;
  const { total } = planTotal(body);
  if (ceiling !== null && total > ceiling) return `Сума ${money(total)} більша за пообіцяну: не більше ніж ${money(ceiling)}. Нові роботи оформіть окремим планом.`;
  return null;
}

// Що не дасть зберегти. Ключ — адреса поля: 'title', '0.name', '0.1.price'
export function errorsOf(body) {
  const out = {};
  if (!body.title) out.title = 'Вкажіть назву плану';
  body.stages.forEach((s, i) => {
    if (!s.name) out[`${i}.name`] = 'Вкажіть назву етапу';
    s.works.forEach((w, j) => {
      if (!w.name) out[`${i}.${j}.name`] = 'Вкажіть назву роботи';
      if (w.price === null && s.cost === 'shown') out[`${i}.${j}.price`] = 'Вкажіть ціну в гривнях, наприклад 1500';
      if (w.qty === null) out[`${i}.${j}.qty`] = 'Кількість: від 1 до 99';
      if (w.discount === null) out[`${i}.${j}.discount`] = 'Знижка: від 0 до 100%';
    });
  });
  return out;
}

// Назва, яку писали для себе, а не для пацієнта: «імпл 36?? після КТ, уточн.»
const INTERNAL = /\?|!!|уточн|узгод|спитати|нагадати|не забути|(^|[\s.,(])(імпл|пломб|ендо|орто|конс|вид|ат|ін|зн)\.?(?=$|[\s.,)\d])/i;
export const looksInternal = (text) => INTERNAL.test(text);

// Зберегти можна, але перед публікацією варто глянути
export function warningsOf(body) {
  const out = [];
  if (!body.stages.length) out.push('У плані ще немає етапів');
  body.stages.forEach((s, i) => {
    const at = `Етап ${i + 1}`;
    if (looksInternal(s.name)) out.push(`${at}: назва «${s.name}» схожа на внутрішню нотатку`);
    s.works.forEach((w) => {
      if (looksInternal(w.name)) out.push(`${at}: робота «${w.name}» схожа на внутрішню нотатку`);
      if (s.cost !== 'shown') return;
      if (w.cc && workTotal(w) !== null && workTotal(w) !== workTotal(w.cc)) out.push(`${at}: «${w.name}» — ${money(workTotal(w))}, а в ClinicCards ${money(workTotal(w.cc))}`);
      if (w.price === 0) out.push(`${at}: робота «${w.name}» має ціну 0 грн`);
    });
    if (s.state === 'done' && s.name && stageTotal(s) === null) out.push(`${at}: виконано, а вартості не показано`);
    if (s.name && !s.text) out.push(`${at}: немає пояснення для пацієнта`);
  });
  return out;
}

export function move(list, from, by) {
  const to = from + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

// Триває лише один етап: попередній «Триває» стає виконаним, якщо він раніше, або «Попереду», якщо пізніше.
// Розпочатий етап уже не «за потреби», а у виконаного вартість відома, тож показуємо її
const withState = (s, state) => ({
  ...s, state, optional: state === 'next' && s.optional,
  cost: state === 'done' && s.works?.length && s.works.every((w) => parseMoney(w.price) !== null) ? 'shown' : s.cost,
});
export const setStageState = (stages, index, state) => stages.map((s, i) => {
  if (i === index) return withState(s, state);
  return state === 'now' && s.state === 'now' ? withState(s, i < index ? 'done' : 'next') : s;
});

export function changeText(c) {
  if (c.kind === 'added') return `Додано етап ${c.stage} «${c.name}»`;
  if (c.kind === 'removed') return `Прибрано етап «${c.name}»`;
  if (c.kind === 'text') return `Етап ${c.stage} «${c.name}»: змінено опис або роботи`;
  if (c.kind === 'state') return `Етап ${c.stage} «${c.name}»: ${STAGE_STATE[c.state].toLowerCase()}`;
  if (c.kind === 'optional') return `Етап ${c.stage} «${c.name}»: ${c.optional ? 'тепер за потреби' : 'підтверджено, він потрібен'}`;
  if (c.now === null && c.cost === 'visits') return `Етап ${c.stage} «${c.name}»: тепер оплата за кожен візит`;
  if (c.was === null) return `Етап ${c.stage} «${c.name}»: визначено вартість, ${money(c.now)}`;
  if (c.now === null) return `Етап ${c.stage} «${c.name}»: вартість визначимо пізніше`;
  return `Етап ${c.stage} «${c.name}»: ${money(c.now)} замість ${money(c.was)}`;
}

export function notIncluded(numbers) {
  if (!numbers.length) return null;
  if (numbers.length === 1) return `Етап ${numbers[0]} сюди не входить`;
  return `Етапи ${numbers.slice(0, -1).join(', ')} і ${numbers.at(-1)} сюди не входять`;
}

export const versionText = (plan, now) => [
  plan.version && `версія ${plan.version}`, `змінено ${formatMoment(plan.updatedAt, now)}`,
].filter(Boolean).join(' · ');

// ── Доступ до лікування: окремо від кабінету, бо це медичні дані ──
const REFUSAL = {
  teen: 'Опікуну лікування відкрити не можна: пацієнтові вже 14 або дата народження невідома.',
};
export function careRow(chat, now) {
  const { care, reason } = chat.cabinet || {};
  if (!care || (reason && !care.at)) return null;
  const refusal = care.refusal && REFUSAL[care.refusal];
  if (care.at) {
    return { text: `Лікування: відкрито ${formatMoment(care.at, now)}${care.refusal ? ', але зараз не діє' : ''}`, note: refusal || null, action: { open: false, label: 'Закрити лікування' } };
  }
  return { text: 'Лікування: закрито', note: refusal || null, action: care.refusal ? null : { open: true, label: 'Відкрити лікування' } };
}
export const careQuestion = (chat, open) => (open
  ? { title: 'Відкрити лікування?', action: 'Перевірено, відкрити', text: `${chat.name} бачитиме в кабінеті опубліковані плани лікування. Відкривайте, лише якщо ви перевірили особу за документом і маєте підписану згоду на передачу медичних даних. Запис про це лишиться в журналі доступу.` }
  : { title: 'Закрити лікування?', action: 'Закрити лікування', text: `${chat.name} більше не бачитиме планів лікування. Візити й дані картки в кабінеті лишаться.` });
