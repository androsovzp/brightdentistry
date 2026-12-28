// «Журнал доступу»: хто входив, з якого пристрою, які розділи відкривав, чиї картки дивився чи змінював.
// Записи — з журналу подій бекенда (services/panel_audit.py). Лише для головного адміністратора.

import { LABEL, TEST_MODE } from './settings.js';
import { formatMoment, formatTime } from './time.js';

export const PAGE_SIZE = 50; // як на сервері
export const PERIODS = [
  { days: 1, key: '1', label: 'Сьогодні' },
  { days: 7, key: '7', label: '7 днів' },
  { days: 30, key: '30', label: '30 днів' },
  { days: 90, key: '90', label: '90 днів' },
];
export const periodOf = (key) => PERIODS.find((p) => p.key === key) || PERIODS[1];
export const KINDS = [['', 'Усе'], ['access', 'Входи'], ['views', 'Розділи'], ['patients', 'Картки пацієнтів'], ['settings', 'Налаштування']];

// Назви розділів — як у меню (components/Shell.jsx)
export const SECTION_LABEL = {
  dialogs: 'Діалоги', calls: 'Дзвінки', patients: 'Пацієнти', surveys: 'Анкети', stats: 'Статистика', sources: 'Джерела',
  texts: 'Тексти бота', orders: 'Замовлення', audit: 'Журнал доступу', settings: 'Налаштування',
};

// № — номер запиту на прив'язку, якщо дія з ним
const PATIENT_ACTION = {
  open: () => 'Відкрито картку',
  note: () => 'Додано нотатку',
  note_delete: () => 'Видалено нотатку',
  tag: () => 'Змінено теги',
  contact: () => 'Змінено зручний зв’язок',
  invite: () => 'Створено запрошення в бот',
  survey: () => 'Надіслано анкету після візиту',
  cabinet_close: () => 'Закрито доступ до картки в кабінеті',
  cabinet_open: () => 'Відкрито доступ до картки в кабінеті',
  care_open: () => 'Відкрито лікування в кабінеті: особу перевірено, згоду отримано',
  care_close: () => 'Закрито лікування в кабінеті',
  plan_open: () => 'Відкрито план лікування',
  plan_source: () => 'Переглянуто план лікування в ClinicCards',
  plan_save: () => 'Збережено план лікування',
  plan_submit: () => 'План лікування передано лікарю',
  plan_approve: () => 'Записано погодження плану лікування',
  plan_publish: () => 'Опубліковано план лікування',
  plan_hide: () => 'Приховано план лікування',
  link: (n) => `Підключено картку за запитом${n}`,
  close: (n) => `Закрито запит${n} на прив’язку («Готово»)`,
  reject: (n) => `Закрито запит${n} на прив’язку: картку не знайдено`,
};

// Що сталося — словами, без роду: «Вхід · Chrome · Windows», «Відкрито розділ «Пацієнти»»
export function describe(row) {
  if (row.event === 'login') return `Вхід${row.device ? ` · ${row.device}` : ''}`;
  if (row.event === 'logout') return 'Вихід';
  if (row.event === 'revoke') return `Завершено сеанс: ${row.target || 'працівник'}`;
  if (row.event === 'view') return `Відкрито розділ «${SECTION_LABEL[row.section] || row.section}»`;
  if (row.event === 'patient') {
    const text = PATIENT_ACTION[row.action];
    return text ? text(row.request ? ` №${row.request}` : '') : 'Дія з карткою';
  }
  const via = row.via === 'bot' ? ' · у боті' : '';
  if (row.event === 'settings.change') {
    if (row.key === TEST_MODE) return `${row.on ? 'Увімкнено тестовий режим' : 'Бот відкрито для всіх пацієнтів'}${via}`;
    return `${row.on ? 'Увімкнено' : 'Вимкнено'}: ${LABEL[row.key] || row.key}${via}`;
  }
  if (row.event === 'settings.tester') {
    // Ім'я з картки покаже сусідня колонка; без картки — ім'я з Telegram
    const who = row.patientId ? '' : `: ${row.target || 'людина, яка ще не запускала бота'}`;
    return `${row.on ? 'Додано в тестувальники' : 'Прибрано з тестувальників'}${who}${via}`;
  }
  return row.event;
}

// Про кого запис: картка, людина без картки, картки вже немає або ні про кого
export function subject(row) {
  if (row.event === 'settings.tester' && row.patientId) return { kind: 'card', id: row.patientId, name: row.patient };
  if (row.event !== 'patient') return null;
  if (row.patientId) return { kind: 'card', id: row.patientId, name: row.patient };
  if (row.tgOnly) return { kind: 'tg', name: 'людина з Telegram без картки' };
  if (row.action === 'close' || row.action === 'reject') return null;
  return { kind: 'gone', name: 'картки вже немає в ClinicCards' };
}

export const pageCount = (total) => Math.max(1, Math.ceil(total / PAGE_SIZE));

// Час запису: «14:05», «вчора, 18:20», а давніше й наперед — «18 груд., 09:30»
export function stamp(ts, now) {
  const moment = formatMoment(ts, now);
  return moment.includes(':') ? moment : `${moment}, ${formatTime(ts)}`;
}
