import { formatPrice } from '@/lib/format';
import { isOnSale } from '@/lib/productUtils';

const SIZES = { lg: 'text-price-lg', md: 'text-price-md', sm: 'text-price-sm' };

export default function Price({ product, quantity = 1, size = 'md', className = '' }) {
  return (
    <p className={`price ${className}`}>
      <span className={`price-now ${SIZES[size]}`}>{formatPrice(product.price * quantity)}</span>
      {isOnSale(product) && (
        <s className="price-old text-small">
          <span className="sr-only">Було </span>
          {formatPrice(product.oldPrice * quantity)}
        </s>
      )}
    </p>
  );
}
