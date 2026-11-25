// Pure helpers shared by the storefront, admin pages and API routes.

// A product can belong to several categories. Older entries only have `category`.
export function getProductCategories(product) {
  if (Array.isArray(product?.categories) && product.categories.length > 0) {
    return product.categories;
  }
  return product?.category ? [product.category] : [];
}

export function productInCategory(product, categoryName) {
  const target = String(categoryName || '').toLowerCase();
  return getProductCategories(product).some((c) => c.toLowerCase() === target);
}

export function countProductsByCategory(products) {
  const counts = {};
  products.forEach((p) => {
    getProductCategories(p).forEach((c) => {
      counts[c] = (counts[c] || 0) + 1;
    });
  });
  return counts;
}

// Discount percent from `oldPrice` (the crossed-out price); 0 when not on sale.
export function getDiscountPercent(product) {
  const oldPrice = Number(product?.oldPrice);
  const price = Number(product?.price);
  if (!oldPrice || !price || oldPrice <= price) return 0;
  return Math.round((1 - price / oldPrice) * 100);
}

export function isOnSale(product) {
  return getDiscountPercent(product) > 0;
}
