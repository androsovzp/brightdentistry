// «Джерела»: мічені посилання на бота. Правила ті самі, що в боті (backend/app/services/traffic.py).
import { share } from './stats.js';

// key — частина адреси: #/sources/90, #/sources/all
export const PERIODS = [
  { days: 7, key: '7', label: '7 днів' },
  { days: 30, key: '30', label: '30 днів' },
  { days: 90, key: '90', label: '90 днів' },
  { days: 0, key: 'all', label: 'Увесь час' },
];
export const periodOf = (key) => PERIODS.find((p) => p.key === key) || PERIODS[1];

// Порядок груп на екрані й у формі «Нове посилання»
export const CATEGORIES = [
  ['organic', 'Органіка', 'Instagram, Google Maps, сайт: люди знайшли клініку самі'],
  ['paid', 'Платна реклама', 'Реклама в соцмережах і пошуку'],
  ['recommendation', 'Рекомендація', 'Посилання, яким пацієнти діляться зі знайомими'],
  ['doctor', 'Направлення лікаря', 'Лікар дає посилання чи QR пацієнтові'],
  ['partner', 'Партнери', 'Інші компанії, блогери, заходи'],
  ['entry', 'Лише спосіб входу', 'QR у клініці, розсилка: рахує входи, але не змінює, звідки людина'],
];
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map(([id, label]) => [id, label]));

export const LABEL_MAX = 96; // як на сервері (services/sources.py)

// Помилка в назві до запиту: та сама перевірка, що на сервері, щоб не чекати відповіді
export function labelError(label, sources, exceptId = null) {
  const clean = label.trim();
  if (!clean) return 'Вкажіть назву';
  if (clean.length > LABEL_MAX) return `Не довше за ${LABEL_MAX} символи`;
  const same = sources.some((s) => s.active && s.id !== exceptId && s.label.trim().toLocaleLowerCase('uk') === clean.toLocaleLowerCase('uk'));
  return same ? 'Таке джерело вже є: у звітах їх не розрізнити' : null;
}

// Групи для таблиці: лише непорожні, у порядку CATEGORIES. archived — показувати й архівні
export function groupSources(sources, { archived = false } = {}) {
  const shown = sources.filter((s) => archived || s.active);
  return CATEGORIES
    .map(([id, label]) => ({ id, label, rows: shown.filter((s) => s.category === id) }))
    .filter((g) => g.rows.length > 0);
}

// Від нових людей: скільки прив'язали картку й попросили запис
export const conversion = (s) => ({ linked: share(s.linked, s.new), booked: share(s.booked, s.new) });

// Без джерела — частка від усіх нових за період
export const unknownShare = (data) => share(data.unknown, data.total);

// Назва файлу QR: латиниця з коду, щоб файл не ламався в месенджерах
export const qrName = (s, kind) => `qr-${s.code}.${kind}`;
