import { getProductCategories } from './productUtils.js';

const BRAND_SYNONYMS = {
  'курапрокс': 'curaprox',
  'біорепаір': 'biorepair',
  'біорепайр': 'biorepair',
  'біорепейр': 'biorepair',
  'биорепаир': 'biorepair',
  'вітіс': 'vitis',
  'витис': 'vitis',
  'песітро': 'pesitro',
  'песитро': 'pesitro',
  'браш': 'brush',
  'бебі': 'baby',
  'брашбебі': 'brush-baby',
  'тус мус': 'tooth mousse',
  'туз мус': 'tooth mousse',
  'тутмус': 'tooth mousse',
  'тусмус': 'tooth mousse',
  'гельдіс': 'geldis',
  'гельдис': 'geldis',
  'гум': 'gum',
  'гам': 'gum',
  'тепе': 'tepe',
  'орал': 'oral',
  'медіка': 'medica',
  'медика': 'medica',
  'флюораід': 'fluor-aid',
};

// Пошук за назвою, категорією, описом, українською назвою бренду й кодом (з нулями на початку чи без)
export function searchIn(products, query) {
  let q = String(query || '').toLowerCase().trim();
  if (!q) return products;

  for (const [synonym, brand] of Object.entries(BRAND_SYNONYMS)) {
    q = q.replace(synonym, brand);
  }
  const isCode = /^\d+$/.test(q);
  const code = q.replace(/^0+/, '');

  const matches = products.filter((p) => {
    if (isCode) {
      const own = String(p.code).replace(/^0+/, '');
      return String(p.code).includes(q) || (code ? own.includes(code) : own === '') || p.title.includes(q);
    }
    return [p.title, getProductCategories(p).join(' '), p.description || '', String(p.code)].some((t) =>
      t.toLowerCase().includes(q)
    );
  });

  // Найближчі збіги — першими: точний код, потім назва; решта в порядку власниці
  const rank = (p) => {
    if (isCode && String(p.code).replace(/^0+/, '') === code) return 0;
    return p.title.toLowerCase().includes(q) ? 1 : 2;
  };
  return matches.map((p, i) => [rank(p), i, p]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((m) => m[2]);
}
