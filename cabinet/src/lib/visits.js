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

// Прохання з бота, яке ще не опрацювали
export const askedText = (v) => (v.asked === 'cancel'
  ? `Ви просили скасувати візит ${dayMonth(v.start)}. Він поки в силі. Ми зв'яжемося з вами й підтвердимо скасування.`
  : `Ви просили перенести візит ${dayMonth(v.start)}. Він поки в силі. Ми зв'яжемося з вами, щоб узгодити час.`);

const stamp = (ts) => new Date(ts).toISOString().replace(/[-:]|\.\d{3}/g, '');
// Без лікаря й імені: календарем часто діляться
export const googleUrl = (v, address) => `https://calendar.google.com/calendar/render?${new URLSearchParams({
  action: 'TEMPLATE', text: 'Візит у Bright', dates: `${stamp(v.start)}/${stamp(v.end)}`, location: address })}`;
