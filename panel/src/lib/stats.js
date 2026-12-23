// Екран «Статистика»: період, підписи показників, порівняння з попереднім періодом і вивантаження в CSV.
// Лише чисті функції — їх перевіряє tests/stats.test.mjs.
import { shiftDay } from './calls.js';

export const MAX_DAYS = 366; // як на сервері (services/stats.py)

export const PRESETS = [
  { id: 'week', label: 'Тиждень', days: 7 },
  { id: 'month', label: 'Місяць', days: 30 },
  { id: 'quarter', label: 'Квартал', days: 90 },
  { id: 'year', label: 'Рік', days: 365 },
];

const KEY = /^\d{4}-\d{2}-\d{2}$/;
const dayNum = (key) => Date.parse(`${key}T00:00:00Z`) / 86_400_000;
export const spanDays = (from, to) => dayNum(to) - dayNum(from) + 1;

// Останні N днів, включно з сьогоднішнім
export const presetRange = (days, today) => ({ from: shiftDay(today, 1 - days), to: today });

// Чому такий період не відкрити; null — усе гаразд. Ті самі правила, що й на сервері
export function rangeError(from, to, today) {
  if (!KEY.test(from || '') || !KEY.test(to || '')) return 'Оберіть обидві дати';
  if (from > to) return 'Початок пізніше за кінець';
  if (to > today) return 'Кінець періоду — не пізніше за сьогодні';
  if (spanDays(from, to) > MAX_DAYS) return 'Не довше за рік';
  return null;
}

// Який пресет зараз обрано (або null — «Свої дати»)
export const presetOf = (from, to, today) => PRESETS.find((p) => to === today && spanDays(from, to) === p.days)?.id || null;

// ── Числа ──────────────────────────────────────────────────
const int = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 });
const one = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 });
export const formatInt = (n) => int.format(n);

// 75 → «1 хв 15 с», 1200 → «20 хв», 5400 → «1 год 30 хв»
export function formatDuration(seconds) {
  if (seconds === null || seconds === undefined) return '—';
  const s = Math.round(seconds);
  if (s < 60) return `${s} с`;
  const min = Math.round(s / 60);
  if (s < 600) return `${Math.floor(s / 60)} хв${s % 60 ? ` ${s % 60} с` : ''}`;
  if (min < 60) return `${min} хв`;
  if (min < 24 * 60) {
    const h = Math.floor(min / 60);
    return `${h} год${min % 60 ? ` ${min % 60} хв` : ''}`;
  }
  // Від доби — дні й години: хвилини тут нічого не додають, а «121 год 56 хв» не вміщується в картку
  const hours = Math.round(min / 60);
  const d = Math.floor(hours / 24);
  return `${d} дн${hours % 24 ? ` ${hours % 24} год` : ''}`;
}

export const formatHours = (h) => (h === null || h === undefined ? '—' : h < 1 ? `${Math.round(h * 60)} хв` : `${one.format(h)} год`);

export function formatValue(kind, v) {
  if (v === null || v === undefined) return '—';
  if (kind === 'pct') return `${one.format(v)}%`;
  if (kind === 'score') return `${v > 0 ? '+' : ''}${one.format(v)}`;
  if (kind === 'seconds') return formatDuration(v);
  if (kind === 'uah') return `${int.format(v)} грн`;
  return int.format(v);
}

// Велике число в картці показника: пари «число + одиниця», щоб одиниці писати дрібніше й переносити рядок лише між парами.
// «5 дн 2 год» → [['5', 'дн'], ['2', 'год']]; «1 250 грн» (у числі нерозривний пробіл) → [['1 250', 'грн']]
export function valueParts(kind, v) {
  const text = formatValue(kind, v);
  if (v === null || v === undefined || !['seconds', 'uah'].includes(kind)) return [[text, '']];
  const words = text.split(' ');
  const pairs = [];
  for (let i = 0; i < words.length; i += 2) pairs.push([words[i], words[i + 1] || '']);
  return pairs;
}

// Частка «з N» для підпису під числом: 7 з 20 → «35%»
export const share = (part, whole) => (whole ? `${one.format(Math.round((1000 * part) / whole) / 10)}%` : '—');

// ── Показники вгорі екрана ─────────────────────────────────
// better: up — більше краще, down — менше краще, null — ні те ні інше (звернень у підтримку не «має бути більше»)
export const KPIS = [
  { key: 'newUsers', label: 'Нові люди в боті', kind: 'count', better: 'up', hint: 'Уперше натиснули «Старт» за період' },
  { key: 'activeUsers', label: 'Активні в боті', kind: 'count', better: 'up', hint: 'Різні люди, які натискали кнопки або писали боту', events: true },
  { key: 'bookings', label: 'Запити на запис', kind: 'count', better: 'up', hint: 'Запис або консультація з меню бота', events: true },
  { key: 'coverage', label: 'Пацієнти з ботом', kind: 'pct', better: 'up', hint: 'Частка пацієнтів із візитом за період, які прив\'язали бота' },
  { key: 'selfConfirmed', label: 'Підтвердили самі', kind: 'pct', better: 'up', hint: 'Частка візитів, які пацієнт підтвердив кнопкою в нагадуванні' },
  { key: 'noShow', label: 'Неявки', kind: 'pct', better: 'down', hint: 'Частка завершених візитів зі статусом «Пропущено»' },
  { key: 'csat', label: 'Задоволені (CSAT)', kind: 'pct', better: 'up', hint: 'Оцінки 4–5 серед усіх оцінок після візиту' },
  { key: 'nps', label: 'NPS', kind: 'score', better: 'up', hint: 'Від −100 до +100: готовність порадити клініку' },
  { key: 'dialogs', label: 'Звернення в підтримку', kind: 'count', better: null, hint: 'Нові та повторні звернення' },
  { key: 'firstResponse', label: 'Перша відповідь', kind: 'seconds', better: 'down', hint: 'Медіана, лише для звернень у робочий час клініки' },
  { key: 'orders', label: 'Замовлення', kind: 'count', better: 'up', hint: 'Замовлення з магазину, що пройшли через бекенд' },
  { key: 'revenue', label: 'Сума замовлень', kind: 'uah', better: 'up', hint: 'Без урахування скасувань' },
];

// Зміна до попереднього періоду: { text, dir: up | down | flat, good: true | false | null } або null, якщо порівнювати нема з чим.
// Частки й NPS — різниця в пунктах; кількості, гроші й час — у відсотках.
export function delta({ kind, better }, { value, prev }) {
  if (value === null || value === undefined || prev === null || prev === undefined) return null;
  const diff = value - prev;
  const dir = Math.abs(diff) < 1e-9 ? 'flat' : diff > 0 ? 'up' : 'down';
  const good = dir === 'flat' || !better ? null : (dir === better);
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
  if (dir === 'flat') return { text: 'без змін', dir, good };
  if (kind === 'pct') return { text: `${sign}${one.format(Math.abs(diff))} п. п.`, dir, good };
  if (kind === 'score') return { text: `${sign}${one.format(Math.abs(diff))}`, dir, good };
  if (prev === 0) return { text: `${sign}${kind === 'seconds' ? formatDuration(Math.abs(diff)) : int.format(Math.abs(diff))}`, dir, good };
  return { text: `${sign}${int.format(Math.round((Math.abs(diff) / prev) * 100))}%`, dir, good };
}

// ── Періоди словами ────────────────────────────────────────
const dm = new Intl.DateTimeFormat('uk-UA', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const dmy = new Intl.DateTimeFormat('uk-UA', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const at = (key) => Date.parse(`${key}T00:00:00Z`);
export const shortDay = (key) => dm.format(at(key));
export const longDay = (key) => dmy.format(at(key)).replace(/\s*р\.$/, '');

// «1 груд. – 30 груд. 2026»; рік — лише раз, якщо він один
export function rangeLabel(from, to) {
  if (from === to) return longDay(from);
  return from.slice(0, 4) === to.slice(0, 4) ? `${shortDay(from)} – ${longDay(to)}` : `${longDay(from)} – ${longDay(to)}`;
}

// Підпис стовпчика: день «8 груд.» або тиждень «з 7 груд.»
export const bucketLabel = (key, bucket) => (bucket === 'week' ? `тиждень з ${shortDay(key)}` : shortDay(key));

// ── Шкала графіка ──────────────────────────────────────────
// Верх осі — «кругле» число не менше за максимум, і 2–4 поділки до нього
// (лише цілі кількості: крок не менший за 1)
export function niceScale(max) {
  if (!(max > 0)) return { top: 1, ticks: [0, 1] };
  const raw = max / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw));
  const top = Math.ceil(max / step) * step;
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
}

// Які підписи під стовпчиками показати, щоб вони не налазили: перший, останній і рівномірно між ними
export function labelEvery(count, room = 8) {
  if (count <= room) return () => true;
  const every = Math.ceil((count - 1) / (room - 1));
  return (i) => i === count - 1 || (i % every === 0 && count - 1 - i >= every / 2);
}

// ── CSV ────────────────────────────────────────────────────
export const VIA = { chat: 'Написати в чаті', call: 'Зателефонувати' };
export const ANSWERS = { confirm: 'Підтвердили', reschedule: 'Просили перенести', cancel: 'Скасували', call_me: 'Просили передзвонити' };
export const DELIVERY = { nova_poshta: 'Нова Пошта', pickup: 'Самовивіз' };
export const PAYMENT = { prepayment: 'Передоплата', at_clinic: 'У клініці' };
// Як у боті (services/traffic.py), без значків
export const CATEGORY = {
  organic: 'Органіка', paid: 'Платна реклама', recommendation: 'Рекомендація', doctor: 'Направлення лікаря',
  partner: 'Партнери', entry: 'Лише спосіб входу', unknown: '',
};

const cell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const num = (v) => (v === null || v === undefined ? '' : String(v).replace('.', ',')); // Excel з українськими налаштуваннями чекає кому

// Усе з екрана — одним файлом: розділи один під одним, роздільник «;», UTF-8 з BOM (щоб Excel не зламав кирилицю)
export function toCsv(r) {
  const out = [];
  const row = (...cells) => out.push(cells.map(cell).join(';'));
  const blank = () => out.push('');
  row('Статистика Bright Dentistry', `${r.from} – ${r.to}`, `порівняння з ${r.prevFrom} – ${r.prevTo}`);
  if (r.eventsSince) row('Дії в боті й панелі рахуємо з', r.eventsSince);
  blank();
  row('Показник', 'За період', 'Попередній період');
  KPIS.forEach((k) => row(k.label, num(r.kpis[k.key]?.value), num(r.kpis[k.key]?.prev)));
  blank();
  row(r.bucket === 'week' ? 'Тиждень з' : 'День', 'Нові люди', 'Активні', 'Звернення', 'Запити на запис');
  r.trend.forEach((t) => row(t.d, t.newUsers, t.activeUsers, t.dialogs, t.bookings));
  blank();
  row('Джерело', 'Тип', 'Нові', "Прив'язали бота", 'Запит на запис');
  r.acquisition.sources.forEach((s) => row(s.label, CATEGORY[s.category] ?? s.category, s.new, s.linked, s.booked));
  row('Заблокували бота', r.acquisition.blocked);
  blank();
  row('Кнопка меню', 'Натискань');
  r.bot.menu.forEach((m) => row(m.label, m.n));
  blank();
  row('Запит на запис до', 'Запитів');
  r.bot.bookingDoctors.forEach((m) => row(m.label, m.n));
  Object.entries(r.bot.bookingVia).forEach(([k, n]) => row(`Як продовжити: ${VIA[k] || k}`, n));
  blank();
  const v = r.visits;
  row('Візити', 'Кількість');
  row('Нагадування дійшли', v.reminded);
  Object.entries(v.answers).forEach(([k, n]) => row(ANSWERS[k] || k, n));
  row('Без відповіді', v.noAnswer);
  row('Медіана часу відповіді, год', num(v.responseHours));
  row('Відмітки дзвінків у панелі', v.calls.marks);
  row('Недозвони', v.calls.missed);
  row('Неявки з ботом', `${v.noShow.withBot.missed} з ${v.noShow.withBot.visits}`);
  row('Неявки без бота', `${v.noShow.withoutBot.missed} з ${v.noShow.withoutBot.visits}`);
  blank();
  const c = r.cancels;
  if (c) { // немає, лише поки сервер старіший за панель
    row('Скасування й перенесення', 'Кількість');
    row('Візитів у розкладі', c.visits);
    row('Скасовано', c.cancelled);
    row('Із них причину вказано', c.withReason);
    c.reasons.forEach((m) => row(`Причина скасування: ${m.label}`, m.n));
    row('Перенесено', c.moved);
    row('Із них причину вказано', c.movedWithReason);
    c.movedReasons.forEach((m) => row(`Причина перенесення: ${m.label}`, m.n));
    blank();
    row('Лікар', 'Візитів у розкладі', 'Скасовано', 'Перенесено');
    c.doctors.forEach((d) => row(d.name, d.visits, d.cancelled, d.moved));
    blank();
  }
  row('Лікар', 'Оцінок', 'CSAT, %', 'NPS');
  r.quality.doctors.forEach((d) => row(d.name, d.n, num(d.csat), num(d.nps)));
  row('Анкет надіслано', r.quality.invited);
  row('Із них заповнили', r.quality.completed);
  blank();
  const s = r.support;
  row('Підтримка', 'Значення');
  row('Звернення', s.dialogs);
  row('Із них повторні', s.repeat);
  row('Перша відповідь у робочий час, с', num(s.firstResponseWork));
  row('Перша відповідь у неробочий час, с', num(s.firstResponseOff));
  row(`Чекали понад ${s.slaMinutes} хв (робочий час)`, s.late);
  blank();
  row('Товар', 'Штук', 'Сума, грн');
  r.shop.top.forEach((t) => row(t.label, t.qty, t.sum));
  row('Замовлень', r.shop.orders);
  row('Сума замовлень, грн', r.shop.revenue);
  blank();
  row('Працівник', 'Відповіді', 'Дзвінки', 'Завдання', 'Через панель, %');
  r.team.forEach((t) => row(t.name, t.replies, t.calls, t.tasks, num(t.panelShare)));
  return `\uFEFF${out.join('\r\n')}\r\n`;
}
