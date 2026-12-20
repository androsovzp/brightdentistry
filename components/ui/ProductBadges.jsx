import { getDiscountLabel, isOnSale } from '@/lib/productUtils';

// Бейджі товару, не більше двох. Вік і «Хіт» додамо, коли ці поля з'являться в каталозі.
export default function ProductBadges({ product, className = '' }) {
  const onSale = isOnSale(product);
  if (!onSale && product.inStock) return null;
  return (
    <div className={`flex flex-wrap gap-1 ${className}`}>
      {onSale && <span className="badge-sale">{getDiscountLabel(product)}</span>}
      {!product.inStock && <span className="badge-oos">Немає в наявності</span>}
    </div>
  );
}
