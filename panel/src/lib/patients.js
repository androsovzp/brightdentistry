// «Пацієнти»: пошук, картка, запити на прив'язку. Правила ті самі, що в боті (backend/app/services/panel_patients.py).

import { dayKey, formatVisit } from './time.js';

export const PAGE_SIZE = 25; // як на сервері
export const NOTE_MAX = 1000;
export const TAG_MAX = 48;
export const TIME_MAX = 64;

export const CHANNELS = [['telegram', 'Telegram'], ['call', 'Дзвінок'], ['sms', 'SMS / Viber']];
export const CHANNEL_LABEL = Object.fromEntries(CHANNELS);
export const RELATION = { self: 'сам(а)', guardian: 'опікун' };

// Адреса: #/patients — пошук, #/patients/requests — запити, #/patients/<id> — картка (t123 — людина з Telegram без картки),
// #/patients/<id>/plan/<номер або new> — план лікування
export function viewOf(route) {
  if (!route[1]) return { view: 'search' };
  if (route[1] === 'requests') return { view: 'requests' };
  const id = decodeURIComponent(route[1]);
  return route[2] === 'plan' && route[3] ? { view: 'plan', id, plan: route[3] } : { view: 'card', id };
}

// 1990-05-17 → 17.05.1990
export function formatBirthday(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw || '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : raw || null;
}

// Дата візиту: рік — лише коли він не поточний, інакше травень наступного року стоїть «раніше» за грудень
export function visitDate(ts, now) {
  const year = (t) => dayKey(t).slice(0, 4);
  return year(ts) === year(now) ? formatVisit(ts) : `${formatVisit(ts).replace(',', ` ${year(ts)},`)}`;
}

// Анкета після візиту: стан словами і чи можна надіслати її вручну. Одне запрошення на візит, як у боті
export const SURVEY_STATE = { sent: 'Анкету надіслано', done: 'Анкету заповнено', failed: 'Анкета не дійшла' };
export const canAsk = (p, v) => v.status === 'VISITED' && !v.missing && !v.survey && p.canWrite;

export const pageCount = (total) => Math.max(1, Math.ceil(total / PAGE_SIZE));

// Що бачать у рядку і картці: три ознаки, як у боті (📱 🔗 ✉️), але словами
export const reach = (p) => [
  { key: 'telegram', ok: p.telegram, yes: 'Telegram', no: 'Без Telegram' },
  { key: 'linked', ok: p.linked, yes: "Картку прив'язано", no: "Картку не прив'язано" },
  { key: 'canWrite', ok: p.canWrite, yes: 'Можна написати', no: 'Писати не можна' },
];

// Розмова з пацієнтом: перша наявна в його чатах
export const dialogOf = (card) => card.chats.find((c) => c.dialogId)?.dialogId ?? null;

// Новий тег: та сама назва без огляду на регістр — той самий тег
export function tagError(name) {
  const clean = name.trim();
  if (!clean) return 'Вкажіть назву';
  if (clean.length > TAG_MAX) return `Не довше за ${TAG_MAX} символи`;
  return null;
}
export const sameTag = (name, tags) => tags.find((t) => t.name.toLocaleLowerCase('uk') === name.trim().toLocaleLowerCase('uk')) || null;

// Пояснення до запиту: що перевірити, перш ніж підключати картку
export function requestHint(req) {
  if (req.candidates.length === 0) return 'Карток із цим номером немає. Якщо людина — пацієнт клініки, знайдіть картку й прив’яжіть чат у боті; інакше — «Не знайдено».';
  if (req.candidates.length > 1) return 'Кілька карток з одним номером: часто це батьки й діти. Підключайте кожну окремо й обирайте, хто пише — сам пацієнт чи опікун.';
  return 'Перевірте, що це та сама людина: ім’я в Telegram, дата народження. Помилка відкриє людині чужу картку.';
}
