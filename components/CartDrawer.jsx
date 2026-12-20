import Link from 'next/link';
import { X } from 'lucide-react';
import { useCart } from '@/lib/store';
import { useCatalog } from '@/lib/useCatalog';
import { countProducts, formatPrice } from '@/lib/format';
import { productHref } from '@/lib/productUtils';
import Dialog from './ui/Dialog';
import EmptyState from './ui/EmptyState';
import Price from './ui/Price';
import ProductImage from './ui/ProductImage';
import QuantityStepper from './ui/QuantityStepper';
import ProductCard from './ProductCard';

export default function CartDrawer() {
  const { cart, isCartOpen, setIsCartOpen, setQuantity, removeFromCart, totalPrice, totalCount, savings } = useCart();
  const isEmpty = cart.length === 0;
  const catalog = useCatalog(isCartOpen && isEmpty);
  const close = () => setIsCartOpen(false);

  return (
    <Dialog open={isCartOpen} onClose={close} label="Кошик" className="ml-auto h-dvh w-full md:max-w-drawer">
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-ink-line px-4 py-3">
          <h2 className="text-h3">Кошик{!isEmpty && ` · ${countProducts(totalCount)}`}</h2>
          <button type="button" onClick={close} aria-label="Закрити кошик" className="btn-icon">
            <X size={24} />
          </button>
        </div>

        {isEmpty ? (
          <div className="thin-scrollbar flex-1 overflow-y-auto p-4">
            <EmptyState title="Тут поки порожньо" as="p">
              <Link href="/catalog" onClick={close} className="btn-secondary">Перейти в каталог</Link>
            </EmptyState>
            {catalog && (
              <section className="space-y-3">
                <h3 className="text-h3">Популярне</h3>
                <div className="grid grid-cols-2 gap-2.5">
                  {catalog.getHits(4).map((product) => (
                    <ProductCard key={product.id} product={product} headingLevel="h4" />
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : (
          <>
            <ul className="thin-scrollbar flex-1 divide-y divide-ink-line overflow-y-auto px-4">
              {cart.map(({ product, quantity }) => (
                <li key={product.id} className="flex gap-3 py-4">
                  <span className="flex h-18 w-18 shrink-0 items-center justify-center rounded-thumb border border-ink-line bg-white p-1">
                    <ProductImage src={product.image} compact />
                  </span>
                  <div className="min-w-0 flex-1 space-y-2">
                    <Link href={productHref(product)} onClick={close} className="line-clamp-2 text-card-title hover:text-pink-700">
                      {product.title}
                    </Link>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <QuantityStepper value={quantity} label={product.title} onChange={(q) => setQuantity(product.id, q)} />
                      <Price product={product} quantity={quantity} size="sm" className="flex-col items-end" />
                    </div>
                    <button type="button" onClick={() => removeFromCart(product.id)} aria-label={`Видалити: ${product.title}`} className="btn-text btn-sm -ml-2">
                      Видалити
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="space-y-3 border-t border-ink-line bg-paper-warm p-4">
              {savings > 0 && (
                <p className="flex justify-between font-bold text-success">
                  <span>Економія</span>
                  <span>−{formatPrice(savings)}</span>
                </p>
              )}
              <p className="flex items-baseline justify-between">
                <span className="text-body-strong">Разом</span>
                <span className="text-price-md tabular-nums">{formatPrice(totalPrice)}</span>
              </p>
              <Link href="/checkout" onClick={close} className="btn-primary w-full">Оформити замовлення</Link>
              <p className="text-small text-ink-muted">Доставка — за тарифами Нової Пошти, або самовивіз у Вінниці.</p>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
