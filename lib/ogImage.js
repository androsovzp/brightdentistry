import { createHash } from 'node:crypto';
import { getProductCategories } from '@/lib/productUtils';

// Змінюйте, коли міняється сам шаблон у pages/api/og/[code].jsx: тоді месенджери завантажать нові картинки
const TEMPLATE = '1';

export const productPhoto = (product) => (product.images || []).find(Boolean) || product.image || null;

// «… 100 мл (000112)» → «… 100 мл»: службовий номер у кінці назви покупцеві не потрібен
// Число й одиниця («50 мл», «3–5 років») не розриваються між рядками.
export const ogTitle = (product) =>
  String(product.title)
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .replace(/(\d) - (\d)/g, '$1–$2')
    .replace(/(\d) (?=(мл|мм|м|шт|рок|рік|міс)(?![A-Za-z]))/g, '$1\u00A0')
    .trim();

export const ogCategory = (product) => getProductCategories(product)[0] || '';

export function ogVersion(product) {
  const parts = [TEMPLATE, ogTitle(product), ogCategory(product), productPhoto(product)];
  return createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 8);
}

// Адреса змінюється разом із назвою, категорією чи фото, тож месенджери не показують стару картинку
export const ogImageHref = (product) => `/api/og/${encodeURIComponent(product.code)}?v=${ogVersion(product)}`;
