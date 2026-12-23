import { dayMonth, sameDay } from './time.js';

export const STATUS = {
  planned: ['status-done', 'calendar', 'Заплановано'],
  confirmed: ['status-success', 'calendar-check', 'Підтверджено'],
  waiting: ['status-waiting', 'hourglass', 'Очікує підтвердження'],
  pre: ['status-new', 'calendar-plus', 'Попередній запис'],
  now: ['status-progress', 'user-check', 'Триває'],
  done: ['status-done', 'check', 'Відбувся'],
  moved: ['status-done', 'calendar-clock', 'Перенесено'],
  cancelled: ['status-done', 'calendar-x', 'Скасовано'],
  missed: ['status-done', 'calendar-off', 'Не відбувся'],
  ask: ['status-attention', 'phone', 'Уточніть у клініці'],
};
export const isOff = (v) => v.status === 'moved' || v.status === 'cancelled';
export const isQuiet = (v) => isOff(v) || v.status === 'done' || v.status === 'missed';

// Найближчий день картки: усі візити цього дня, крім скасованих
export function nearest(visits, card) {
  const mine = visits.filter((v) => v.card === card && !isQuiet(v));
  return mine.filter((v) => sameDay(v.start, mine[0].start));
}

export const REASONS = [['illness', 'Хвороба'], ['work', 'Робота або навчання'], ['family', 'Сімейні обставини'],
  ['money', 'Фінанси'], ['clinic', 'Обрали іншу клініку'], ['other', 'Інше']];
export const DAYS = [['Пн', 'понеділок'], ['Вт', 'вівторок'], ['Ср', 'середа'], ['Чт', 'четвер'], ['Пт', "п'ятниця"], ['Сб', 'субота'], ['Нд', 'неділя']];
export const PARTS = [['morning', 'Ранок', '09:00–12:00', 'зранку'], ['day', 'День', '12:00–16:00', 'вдень'], ['evening', 'Вечір', '16:00–19:00', 'увечері']];

// «Зручно: вівторок, четвер, увечері.»
export function wishText({ days = [], part }) {
  const list = [...[...days].sort().map((d) => DAYS[d][1]), PARTS.find((p) => p[0] === part)?.[3]].filter(Boolean);
  return `Зручно ${list.length ? `${days.length ? ': ' : ''}${list.join(', ')}` : 'будь-коли'}.`.replace('Зручно :', 'Зручно:');
}

export const askedText = (v) => (v.asked.action === 'cancel'
  ? `Візит ${dayMonth(v.start)} поки в силі. Ми зв'яжемося з вами й підтвердимо скасування.`
  : `Візит ${dayMonth(v.start)} поки в силі. Ми зв'яжемося з вами, щоб узгодити час.`);

// Що людина передала, повними реченнями
export function sentLines({ action, reason, days, part, comment }) {
  const why = REASONS.find((r) => r[0] === reason)?.[1];
  return [action === 'cancel' ? 'Скасувати візит.' : `Перенести. ${wishText({ days, part })}`, why && `Причина: ${why}.`, comment && `Коментар: ${comment}`].filter(Boolean);
}

const stamp = (ts) => new Date(ts).toISOString().replace(/[-:]|\.\d{3}/g, '');
// Без лікаря й імені: календарем часто діляться
export const googleUrl = (v, address) => `https://calendar.google.com/calendar/render?${new URLSearchParams({
  action: 'TEMPLATE', text: 'Візит у Bright', dates: `${stamp(v.start)}/${stamp(v.end)}`, location: address })}`;
