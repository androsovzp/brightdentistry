// План лікування словами. Суми рахує сервер (services/plans.py), тут — лише вигляд.
const NBSP = '\u00A0';

// Копійки → «33 500 грн», «12,50 грн»
export function money(kop) {
  const [whole, rest] = [Math.trunc(kop / 100), kop % 100];
  return `${String(whole).replace(/\B(?=(\d{3})+$)/g, NBSP)}${rest ? `,${String(rest).padStart(2, '0')}` : ''}${NBSP}грн`;
}

export const STATE = { done: 'Виконано', now: 'Триває', next: 'Попереду' };

// Де людина зараз: етап, що триває, або найближчий попереду. Етап «за потреби» — лише коли інших немає. finished — усе виконано
const ahead = (stages) => { const sure = stages.findIndex((s) => s.state === 'next' && !s.optional); return sure >= 0 ? sure : stages.findIndex((s) => s.state === 'next'); };
export function progress(stages) {
  const now = stages.findIndex((s) => s.state === 'now');
  const at = now >= 0 ? now : ahead(stages);
  if (at < 0) return { finished: true, at: stages.length - 1, next: null };
  const rest = stages.slice(at + 1);
  return { finished: false, at, going: now >= 0, next: rest[ahead(rest)] || null };
}

// «етап 4 з 10, 2 з них — за потреби»
export function stageOf(stages, at) {
  const maybe = stages.filter((s) => s.optional).length;
  return `етап ${at + 1} з ${stages.length}${maybe ? `, ${maybe} з них — за потреби` : ''}`;
}

// «Етап 4 сюди не входить», «Етапи 4 і 5 сюди не входять»
export function notIncluded(numbers) {
  if (!numbers.length) return null;
  if (numbers.length === 1) return `Етап ${numbers[0]} сюди не входить`;
  return `Етапи ${numbers.slice(0, -1).join(', ')} і ${numbers.at(-1)} сюди не входять`;
}

export const stateText = (s) => (s.optional ? 'За потреби' : STATE[s.state]);

// Етап без суми: коротко в заголовку й докладніше всередині
export const PER_VISIT = 'Кожен візит оплачується окремо, після проведення';
export const noSum = (s) => (s.cost === 'visits' ? 'Оплата за візит' : s.state === 'done' ? 'Вартість не вказано' : 'Вартість визначимо');
export const laterText = (s) => s.later || (s.cost === 'visits' ? PER_VISIT : s.state === 'done' ? null : 'Визначимо вартість на цьому етапі');

// Головна сума плану й рядки під нею. Виконане вже відоме, решта орієнтовна; cap — межа, вище якої сума не підніметься
export function costOf(plan) {
  if (plan.stages.every((s) => s.state === 'done')) return { label: 'Вартість виконаного лікування', sum: plan.done, rows: [], note: null };
  const rows = plan.done === null ? [] : [['Вже виконано', plan.done]];
  if (plan.cap) {
    return { label: 'Вартість усього лікування — не більше ніж', sum: plan.total, rows: rows.length && plan.ahead !== null ? [...rows, ['Попереду, не більше ніж', plan.ahead]] : rows,
      note: 'Рахували за найскладнішим варіантом: може вийти дешевше, дорожче — ні.' };
  }
  return { label: 'Орієнтовна вартість визначених етапів попереду', sum: plan.ahead, rows, note: plan.ahead === null ? null : notIncluded(plan.without) };
}
export const noSumAhead = (plan) => (plan.stages.filter((s) => s.state !== 'done').every((s) => s.cost === 'visits') ? PER_VISIT : 'Вартість визначимо під час лікування');
export const priceNote = (plan) => (plan.cap ? 'Ціни окремих робіт можуть змінитися, але вся сума не перевищить указаної.' : 'Ціни орієнтовні й можуть змінитися під час лікування.');

const day = (iso) => iso.split('-').reverse().join('.');
// «консиліуму 20.12.2026»
export const basisText = (plan) => (plan.basis ? [plan.basis === 'council' ? 'консиліуму' : 'консультації', plan.basisOn && day(plan.basisOn)].filter(Boolean).join(' ') : null);

export function workNote(w) {
  const parts = [];
  if (w.price === null) return w.qty > 1 ? `Кількість: ${w.qty}` : '';
  if (w.qty > 1) parts.push(`${w.qty} × ${money(w.price)}`);
  if (w.discount) parts.push(`Знижка ${w.discount}%`);
  return parts.join(' · ');
}

export function changeText(c) {
  if (c.kind === 'added') return `Додано етап ${c.stage} «${c.name}»`;
  if (c.kind === 'removed') return `Прибрано етап «${c.name}»`;
  if (c.kind === 'text') return `Етап ${c.stage} «${c.name}»: змінено опис або роботи`;
  if (c.kind === 'state') return `Етап ${c.stage} «${c.name}»: ${STATE[c.state].toLowerCase()}`;
  if (c.kind === 'optional') return `Етап ${c.stage} «${c.name}»: ${c.optional ? 'тепер за потреби' : 'підтверджено, він потрібен'}`;
  if (c.now === null && c.cost === 'visits') return `Етап ${c.stage} «${c.name}»: тепер оплата за кожен візит`;
  if (c.was === null) return `Етап ${c.stage} «${c.name}»: визначено вартість, ${money(c.now)}`;
  if (c.now === null) return `Етап ${c.stage} «${c.name}»: вартість визначимо пізніше`;
  return `Етап ${c.stage} «${c.name}»: ${money(c.now)} замість ${money(c.was)}`;
}
