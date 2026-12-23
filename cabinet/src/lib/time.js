// Час завжди київський, навіть якщо людина відкрила кабінет за кордоном: візит — у Вінниці.
// 'Europe/Kiev' — стара назва того самого поясу: її розуміють і давніші телефони.
const TZ = 'Europe/Kiev';
const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];
const SHORT = ['січня', 'лют.', 'бер.', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вер.', 'жовтня', 'лист.', 'грудня']; // на малому листку
const DAYS = ["неділя", 'понеділок', 'вівторок', 'середа', 'четвер', "п'ятниця", 'субота'];
const DAY = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

export function parts(ts) {
  const p = Object.fromEntries(fmt.formatToParts(ts).map((x) => [x.type, x.value]));
  const [y, m, d] = [+p.year, +p.month - 1, +p.day];
  return { y, m, d, wd: new Date(Date.UTC(y, m, d)).getUTCDay(), time: `${p.hour}:${p.minute}`, n: Date.UTC(y, m, d) / 86_400_000 };
}

export const time = (ts) => parts(ts).time;
export const range = (a, b) => (b && b > a ? `${time(a)}–${time(b)}` : time(a));
export const dayMonth = (ts) => { const p = parts(ts); return `${p.d} ${MONTHS[p.m]}`; };
export const dayTitle = (ts) => `${dayMonth(ts)}, ${DAYS[parts(ts).wd]}`;
export const sameDay = (a, b) => parts(a).n === parts(b).n;
export const year = (ts) => parts(ts).y;
export const date = (ts) => { const p = parts(ts); return `${String(p.d).padStart(2, '0')}.${String(p.m + 1).padStart(2, '0')}.${p.y}`; };
export const leaf = (ts, small) => { const p = parts(ts); return { day: DAY[p.wd], num: p.d, month: (small ? SHORT : MONTHS)[p.m] }; };

export function dayLabel(ts, now) {
  const ago = parts(now).n - parts(ts).n;
  return ago === 0 ? 'Сьогодні' : ago === 1 ? 'Вчора' : year(ts) === year(now) ? dayMonth(ts) : `${dayMonth(ts)} ${year(ts)}`;
}
// «15:55» сьогодні, інакше «22 грудня, 15:55»
export const moment = (ts, now) => (sameDay(ts, now) ? time(ts) : `${dayMonth(ts)}, ${time(ts)}`);
