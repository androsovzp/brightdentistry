// Час завжди київський, навіть якщо людина відкрила панель з іншого поясу.
// 'Europe/Kiev' — стара назва того ж поясу: її розуміють і старіші браузери.
const TZ = 'Europe/Kiev';
const MIN = 60_000;

const timeFmt = new Intl.DateTimeFormat('uk-UA', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const keyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const longFmt = new Intl.DateTimeFormat('uk-UA', { timeZone: TZ, day: 'numeric', month: 'long' });
const shortFmt = new Intl.DateTimeFormat('uk-UA', { timeZone: TZ, day: 'numeric', month: 'short' });

export const formatTime = (ts) => timeFmt.format(ts);
export const dayKey = (ts) => keyFmt.format(ts); // 2026-12-20

export const fileStamp = (ts) => `${dayKey(ts)} ${formatTime(ts).replace(':', '-')}`; // для назви завантаженого файлу

const dayNumber = (ts) => Date.parse(`${dayKey(ts)}T00:00:00Z`) / 86_400_000;
const daysAgo = (ts, now) => dayNumber(now) - dayNumber(ts);

// Розділювач у розмові: «Сьогодні», «Вчора», «18 грудня»
export function formatDay(ts, now) {
  const d = daysAgo(ts, now);
  return d === 0 ? 'Сьогодні' : d === 1 ? 'Вчора' : longFmt.format(ts);
}

// У списках: «14:05», «вчора, 18:20», «18 груд.»
export function formatMoment(ts, now) {
  const d = daysAgo(ts, now);
  return d === 0 ? formatTime(ts) : d === 1 ? `вчора, ${formatTime(ts)}` : shortFmt.format(ts);
}

export const formatVisit = (ts) => `${shortFmt.format(ts)}, ${formatTime(ts)}`;

// «чекає 25 хв» → «чекає 2 год» → «чекає 3 дн.»
export function formatWaiting(since, now) {
  const min = Math.max(0, Math.floor((now - since) / MIN));
  if (min < 1) return 'щойно';
  if (min < 60) return `чекає ${min} хв`;
  if (min < 24 * 60) return `чекає ${Math.floor(min / 60)} год`;
  return `чекає ${Math.floor(min / 1440)} дн.`;
}
