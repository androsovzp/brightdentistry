// План лікування словами. Суми рахує сервер (services/plans.py), тут — лише вигляд.
const NBSP = '\u00A0';

// Копійки → «33 500 грн», «12,50 грн»
export function money(kop) {
  const [whole, rest] = [Math.trunc(kop / 100), kop % 100];
  return `${String(whole).replace(/\B(?=(\d{3})+$)/g, NBSP)}${rest ? `,${String(rest).padStart(2, '0')}` : ''}${NBSP}грн`;
}

export const STATE = { done: 'Виконано', now: 'Триває', next: 'Попереду' };

// Де людина зараз: етап, що триває, або найближчий попереду. finished — усе виконано
export function progress(stages) {
  const now = stages.findIndex((s) => s.state === 'now');
  const at = now >= 0 ? now : stages.findIndex((s) => s.state === 'next');
  if (at < 0) return { finished: true, at: stages.length - 1, next: null };
  return { finished: false, at, going: now >= 0, next: stages.slice(at + 1).find((s) => s.state === 'next') || null };
}

// «Етап 4 сюди не входить», «Етапи 4 і 5 сюди не входять»
export function notIncluded(numbers) {
  if (!numbers.length) return null;
  if (numbers.length === 1) return `Етап ${numbers[0]} сюди не входить`;
  return `Етапи ${numbers.slice(0, -1).join(', ')} і ${numbers.at(-1)} сюди не входять`;
}

export const laterText = (stage) => stage.later || 'Визначимо вартість на цьому етапі';

export function workNote(w) {
  const parts = [];
  if (w.qty > 1) parts.push(`${w.qty} × ${money(w.price)}`);
  if (w.discount) parts.push(`Знижка ${w.discount}%`);
  return parts.join(' · ');
}

export function changeText(c) {
  if (c.kind === 'added') return `Додано етап ${c.stage} «${c.name}»`;
  if (c.kind === 'removed') return `Прибрано етап «${c.name}»`;
  if (c.kind === 'text') return `Етап ${c.stage} «${c.name}»: змінено опис або роботи`;
  if (c.kind === 'state') return `Етап ${c.stage} «${c.name}»: ${STATE[c.state].toLowerCase()}`;
  if (c.was === null) return `Етап ${c.stage} «${c.name}»: визначено вартість, ${money(c.now)}`;
  if (c.now === null) return `Етап ${c.stage} «${c.name}»: вартість визначимо пізніше`;
  return `Етап ${c.stage} «${c.name}»: ${money(c.now)} замість ${money(c.was)}`;
}
