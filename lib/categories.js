import categoriesData from '@/public/data/categories.json';

// Картинка й опис за замовчуванням; значення з адмінки мають пріоритет
const DEFAULTS = {
  'Дитячі пасти': { image: 'kids', description: 'Пасти для дітей від першого зуба — оберіть за віком і смаком.' },
  'Дорослі пасти': { image: 'adults', description: 'Щоденний догляд, чутливі зуби, ясна та свіжий подих.' },
  'Щітки': { image: 'brushes', description: 'Мануальні, монопучкові та електричні щітки для дорослих і дітей.' },
  'Ополіскувачі': { image: 'mouthwash', description: 'Для свіжого подиху та догляду за яснами.' },
  'Мінералізація': { image: 'mineralization', description: 'Гелі та креми для догляду за емаллю.' },
  'Додаткові засоби': { image: 'extra', description: 'Флоси, йоржики, серветки та засоби з ксилітолом.' },
};

export const categories = categoriesData.map(({ name, image, description }) => ({
  name,
  image: image || `/images/categories/${DEFAULTS[name]?.image || 'extra'}.webp`,
  description: description || DEFAULTS[name]?.description || '',
}));

export function categoryHref(name) {
  return `/catalog/${encodeURIComponent(name)}`;
}
