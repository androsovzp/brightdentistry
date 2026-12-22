// Екран «Дзвінки»: чисті функції над рядками дня з сервера (GET /api/panel/calls). Перевіряються в tests/calls.test.mjs.
import { formatTime } from './time.js';

export const RESULTS = [
  ['ok', 'Підтверджено'],
  ['miss', 'Не додзвонилися'],
  ['move', 'Перенесено'],
  ['cancel', 'Скасовано'],
];
export const RESULT_LABEL = Object.fromEntries(RESULTS);

// Причина дзвінка: підпис і тон бейджа (status-*)
export const REASONS = {
  cancel: ['Запит на скасування', 'waiting'],
  reschedule: ['Запит на перенесення', 'waiting'],
  call_me: ['Просить передзвонити', 'waiting'],
  undelivered: ['Нагадування не доставлено', 'error'],
  no_response: ['Не відповів на нагадування', 'attention'],
  waiting: ['Нагадування без відповіді', 'progress'],
  not_connected: ['Не підключений до бота', 'done'],
  no_reminder: ['Нагадування не надсилали', 'done'],
};

// Скільки показує «Скасувати» після відмітки. Сервер виконує наслідки через 10 с — із запасом на мережу
export const UNDO_MS = 8000;

// 380971234567 → +380 97 123 45 67
export function formatPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  const m = digits.match(/^(380)(\d{2})(\d{3})(\d{2})(\d{2})$/);
  return m ? `+${m.slice(1).join(' ')}` : `+${digits}`;
}
export const telHref = (raw) => `tel:+${String(raw).replace(/\D/g, '')}`;

const DAY_MS = 86_400_000;
const fromKey = (key) => Date.parse(`${key}T12:00:00Z`); // полудень UTC — той самий день у Києві
const toKey = (ts) => new Date(ts).toISOString().slice(0, 10);
export const shiftDay = (key, n) => toKey(fromKey(key) + n * DAY_MS);

const longDay = new Intl.DateTimeFormat('uk-UA', { timeZone: 'UTC', day: 'numeric', month: 'long', weekday: 'long' });
const shortDay = new Intl.DateTimeFormat('uk-UA', { timeZone: 'UTC', day: 'numeric', month: 'short', weekday: 'short' });

// «8 грудня, вівторок» / «8 груд., вт»
export function dayLabel(key, short = false) {
  const parts = (short ? shortDay : longDay).formatToParts(fromKey(key));
  const pick = (type) => parts.filter((p) => p.type === type).map((p) => p.value).join('');
  return `${pick('day')} ${pick('month')}, ${pick('weekday')}`;
}

// «Завтра, 8 грудня» для вкладки
export function relativeDay(key, today) {
  const diff = Math.round((fromKey(key) - fromKey(today)) / DAY_MS);
  const date = dayLabel(key).split(',')[0];
  return { 0: `Сьогодні, ${date}`, 1: `Завтра, ${date}`, [-1]: `Вчора, ${date}` }[diff] || date;
}

export const needsCall = (row) => row.kind !== 'confirmed';

export function summary(rows) {
  const toCall = rows.filter(needsCall);
  const done = toCall.filter((r) => r.kind === 'done').length;
  return {
    total: rows.length,
    confirmed: rows.length - toCall.length,
    toCall: toCall.length,
    done,
    left: toCall.length - done,
    cc: rows.filter((r) => r.needCc).length,
  };
}

// Той самий номер у кількох пацієнтів дня (родина): { visit: [{ name, at }] }
export function sharedPhones(rows) {
  const byPhone = new Map();
  rows.forEach((r) => r.patient.phones.forEach((p) => byPhone.set(p, [...(byPhone.get(p) || []), r])));
  const out = {};
  rows.forEach((r) => {
    const others = new Map();
    r.patient.phones.forEach((p) => byPhone.get(p).forEach((o) => {
      if (o.patient.id !== r.patient.id) others.set(o.visit, o);
    }));
    if (others.size) out[r.visit] = [...others.values()].map((o) => ({ name: o.patient.name, at: o.at }));
  });
  return out;
}

const norm = (s) => String(s).toLowerCase().replace(/[\s()+-]/g, '');

export function matches(row, query) {
  const q = norm(query);
  if (!q) return true;
  return norm(row.patient.name).includes(q) || row.patient.phones.some((p) => p.includes(q.replace(/^0/, '380')) || p.includes(q));
}

// filters: { only, doctor, reason, query, cc }
export function filterRows(rows, { only = true, doctor = '', reason = '', query = '', cc = false } = {}) {
  return rows.filter((r) => (!only || needsCall(r) || r.needCc)
    && (!doctor || r.doctor === doctor)
    && (!reason || r.reason === reason)
    && (!cc || r.needCc)
    && matches(r, query));
}

// Групи за лікарями в порядку першого візиту; у групі — за часом. Лічильники — за всіма візитами лікаря, не лише видимими
export function groupByDoctor(visible, all = visible) {
  const groups = new Map();
  const group = (r) => {
    const key = r.doctor || 'Без лікаря';
    if (!groups.has(key)) groups.set(key, { doctor: key, rows: [], total: 0, left: 0, cc: 0 });
    return groups.get(key);
  };
  const byTime = (list) => [...list].sort((a, b) => a.at - b.at);
  byTime(all).forEach((r) => {
    const g = group(r);
    g.total += 1;
    if (r.kind === 'todo') g.left += 1;
    if (r.needCc) g.cc += 1;
  });
  byTime(visible).forEach((r) => group(r).rows.push(r));
  return [...groups.values()].filter((g) => g.rows.length).sort((a, b) => a.rows[0].at - b.rows[0].at);
}

export const doctors = (rows) => [...new Set(rows.map((r) => r.doctor).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uk'));

// «Копіювати список»: кому ще дзвонити, щоб вставити в месенджер чи нотатки
export function copyText(rows, key) {
  const lines = groupByDoctor(rows.filter((r) => r.kind === 'todo')).flatMap((g) => [
    `${g.doctor}:`,
    ...g.rows.map((r) => `${formatTime(r.at)} ${r.patient.name} ${r.patient.phones.map(formatPhone).join(', ') || 'без телефону'}`),
    '',
  ]);
  return [`Дзвінки на ${dayLabel(key)}`, '', ...lines].join('\n').trim();
}

// Рядки, які зникли з розкладу, поки екран відкритий: лишаємо закресленими, доки людина не прибере
export function vanished(before, after) {
  const now = new Set(after.map((r) => r.visit));
  return before.filter((r) => r.kind === 'todo' && !now.has(r.visit));
}
