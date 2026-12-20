// Увесь каталог. Модуль важкий (~200 КБ), тому в шапку й кошик він потрапляє лише через lib/useCatalog.js.
import productsData from '@/public/data/products.json';
import categoriesData from '@/public/data/categories.json';
import bannersData from '@/public/data/banners.json';
import { getProductCategories, productInCategory } from '@/lib/productUtils';
import { searchIn } from '@/lib/search';

export function getProducts() {
  return productsData;
}

export function getCategories() {
  return categoriesData;
}

// Слайди банера разом із товаром (null, якщо товар не вказано або його вже немає)
export function getBannerSlides() {
  return bannersData.map((slide) => ({
    id: slide.id,
    image: slide.image,
    product: productsData.find((p) => p.id === slide.productId) || null,
  }));
}

export function getProductsByCategory(categoryName) {
  return productsData.filter((p) => productInCategory(p, categoryName));
}

// «Хіти» — перші товари в порядку, який задає власниця в адмінці
export function getHits(count) {
  return productsData.filter((p) => p.inStock).slice(0, count);
}

// Наступні за товаром у його головній категорії (по колу), лише наявні. Без описів, щоб сторінка лишалася легкою.
export function getSimilar(product, count) {
  const list = getProductsByCategory(getProductCategories(product)[0]);
  const at = list.findIndex((p) => p.id === product.id);
  return [...list.slice(at + 1), ...list.slice(0, at)]
    .filter((p) => p.inStock)
    .slice(0, count)
    .map(({ description, ...rest }) => rest);
}

export function searchProducts(query) {
  return searchIn(productsData, query);
}
