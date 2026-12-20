const NBSP = '\u00A0';

// 3200 → «3 200 грн» (нерозривні пробіли)
export function formatPrice(value) {
  const [whole, fraction] = String(Math.round((Number(value) || 0) * 100) / 100).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${grouped}${fraction ? `,${fraction.padEnd(2, '0')}` : ''}${NBSP}грн`;
}

// pluralize(2, 'товар', 'товари', 'товарів') → «2 товари»
export function pluralize(n, one, few, many) {
  const d10 = n % 10;
  const d100 = n % 100;
  const word = d10 === 1 && d100 !== 11 ? one : d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14) ? few : many;
  return `${n}${NBSP}${word}`;
}

export const countProducts = (n) => pluralize(n, 'товар', 'товари', 'товарів');

// Номер після «+380»: 0971234567 / +380971234567 / 97 123 45 67 → «97 123 45 67»
export function formatLocalPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length > 9 && digits.startsWith('380')) digits = digits.slice(3);
  if (digits.startsWith('0')) digits = digits.slice(1);
  digits = digits.slice(0, 9);
  return [digits.slice(0, 2), digits.slice(2, 5), digits.slice(5, 7), digits.slice(7)].filter(Boolean).join(' ');
}
