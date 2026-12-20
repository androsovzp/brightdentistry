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

// Адреса сторінки товару — за його кодом (унікальний, адмінка це перевіряє). Зміна коду змінює й адресу.
export function productHref(product) {
  return `/product/${encodeURIComponent(product.code)}`;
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

// A product is on sale when it has an `oldPrice` (the crossed-out price) above the current price.
export function isOnSale(product) {
  const oldPrice = Number(product?.oldPrice);
  const price = Number(product?.price);
  return oldPrice > 0 && price > 0 && oldPrice > price;
}

// Discount percent, at least 1 for any real discount; 0 when not on sale.
export function getDiscountPercent(product) {
  if (!isOnSale(product)) return 0;
  return Math.max(1, Math.round((1 - Number(product.price) / Number(product.oldPrice)) * 100));
}

// Badge text in the form the owner chose for this product: "−20%" or "−50 грн".
export function getDiscountLabel(product) {
  if (!isOnSale(product)) return '';
  if (product.discountType === 'amount') {
    return `−${Number(product.oldPrice) - Number(product.price)} грн`;
  }
  return `−${getDiscountPercent(product)}%`;
}

// Final price from the regular price and a discount entered in % or UAH (whole hryvnias).
export function applyDiscount(basePrice, discountType, discountValue) {
  const base = Number(basePrice) || 0;
  const value = Number(discountValue) || 0;
  if (discountType === 'percent') return Math.round(base * (1 - value / 100));
  if (discountType === 'amount') return Math.round(base - value);
  return base;
}
