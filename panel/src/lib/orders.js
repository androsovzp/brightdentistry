// «Замовлення»: замовлення магазину, які прийшли через бекенд (services/panel_orders.py). Лише перегляд.
// Адреси: #/orders — 7 днів, #/orders/30|all, #/orders/7/123 — деталі замовлення 123.

export const PAGE_SIZE = 50; // як на сервері
export const PERIODS = [
  { days: 7, key: '7', label: '7 днів' },
  { days: 30, key: '30', label: '30 днів' },
  { days: 0, key: 'all', label: 'Усі' },
];
export const periodOf = (key) => PERIODS.find((p) => p.key === key) || PERIODS[0];

export function viewOf(route) {
  const period = periodOf(route[1]);
  const id = Number(route[2]);
  return { period, id: Number.isInteger(id) && id > 0 ? id : null };
}

export const DELIVERY = [['', 'Отримання: усі'], ['nova_poshta', 'Нова Пошта'], ['pickup', 'Самовивіз']];
export const DELIVERY_LABEL = { nova_poshta: 'Нова Пошта', pickup: 'Самовивіз' };
export const PAYMENT_LABEL = { prepayment: 'Передплата', at_clinic: 'У клініці' };

// Сповіщення в групу замовлень: [підпис, тон статусу]
export const TELEGRAM = {
  sent: ['Надіслано в групу', 'success'],
  retrying: ['Ще не надіслано, бот повторює', 'attention'],
  failed: ['Не надіслано', 'error'],
};

const uah = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
// 128400 → «1 284 ₴», 9950 → «99,50 ₴»: копійки, якщо є, завжди двома цифрами
export function money(kop) {
  if (kop % 100 === 0) return `${uah.format(kop / 100)} ₴`;
  return `${new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(kop / 100)} ₴`;
}

export function place(o) {
  if (o.delivery === 'pickup') return 'Самовивіз із клініки';
  return ['Нова Пошта', [o.city, o.warehouse].filter(Boolean).join(', ')].filter(Boolean).join(': ');
}

export const pageCount = (total) => Math.max(1, Math.ceil(total / PAGE_SIZE));
