import { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ShoppingBag, X } from 'lucide-react';
import { useCart } from '@/lib/store';
import { formatPrice } from '@/lib/format';
import Dialog from './ui/Dialog';
import Price from './ui/Price';
import ProductBadges from './ui/ProductBadges';
import ProductImage from './ui/ProductImage';
import QuantityStepper from './ui/QuantityStepper';
import HelpBlock from './HelpBlock';
import { AskButton } from './ProductCard';

function Gallery({ images, title }) {
  const [index, setIndex] = useState(0);
  const many = images.length > 1;
  const go = (step) => setIndex((i) => (i + step + images.length) % images.length);

  const handleKeyDown = (e) => {
    if (!many) return;
    if (e.key === 'ArrowLeft') go(-1);
    if (e.key === 'ArrowRight') go(1);
  };

  return (
    <div className="flex min-w-0 flex-col border-b border-ink-line md:w-1/2 md:shrink-0 md:border-b-0 md:border-r" onKeyDown={handleKeyDown}>
      <div className="relative flex aspect-product items-center justify-center p-8 md:min-h-0 md:flex-1">
        <ProductImage key={images[index]} src={images[index]} alt={title} eager />
        {many && (
          <div className="absolute inset-x-2 flex justify-between">
            <button type="button" onClick={() => go(-1)} aria-label="Попереднє фото" className="btn-icon">
              <ChevronLeft size={24} />
            </button>
            <button type="button" onClick={() => go(1)} aria-label="Наступне фото" className="btn-icon">
              <ChevronRight size={24} />
            </button>
          </div>
        )}
      </div>
      {many && (
        <ul className="no-scrollbar flex shrink-0 gap-2 overflow-x-auto px-4 pb-4 pt-1">
          {images.map((src, i) => (
            <li key={src} className="shrink-0">
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Фото ${i + 1} з ${images.length}`}
                aria-pressed={i === index}
                className="flex h-16 w-16 items-center justify-center rounded-thumb border-2 border-ink-line bg-white p-1 aria-pressed:border-pink-600"
              >
                <ProductImage src={src} compact />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProductDetails({ product, onClose }) {
  const { addToCart } = useCart();
  const [quantity, setQuantity] = useState(1);
  const photos = (product.images || []).filter(Boolean);
  const images = photos.length ? [...new Set(photos)] : [product.image];

  return (
    <div className="md:flex md:max-h-dialog">
      <Gallery images={images} title={product.title} />

      {/* Назва, ціна й кнопка лишаються на місці, прокручується лише опис */}
      <div className="thin-scrollbar flex min-w-0 flex-1 flex-col md:overflow-y-auto">
        <div className="shrink-0 space-y-4 p-4 md:p-6">
          <ProductBadges product={product} className="md:pr-14" />
          <div className="space-y-1 md:pr-14">
            <h2 className="heading-2">{product.title}</h2>
            <p className="text-small text-ink-muted">Код {product.code}</p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Price product={product} size="lg" />
            {product.inStock && (
              <p className="flex items-center gap-1.5 text-small font-bold text-success">
                <Check size={20} aria-hidden="true" /> В наявності
              </p>
            )}
          </div>

          {product.inStock ? (
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <QuantityStepper value={quantity} onChange={setQuantity} label={product.title} />
                <button
                  type="button"
                  className="btn-primary min-w-0 flex-1 px-4"
                  onClick={() => {
                    onClose();
                    addToCart(product, quantity);
                  }}
                >
                  <ShoppingBag size={20} aria-hidden="true" />
                  Додати в кошик
                </button>
              </div>
              {quantity > 1 && (
                <p className="text-small text-ink-soft">
                  {quantity} шт — {formatPrice(product.price * quantity)}
                </p>
              )}
            </div>
          ) : (
            <AskButton className="w-full" />
          )}
        </div>

        <section
          aria-label="Опис товару"
          tabIndex={0}
          className="thin-scrollbar space-y-4 border-t border-ink-line p-4 md:min-h-40 md:flex-1 md:overflow-y-auto md:p-6"
        >
          {product.description && (
            <div className="space-y-2">
              <h3 className="text-h3">Опис</h3>
              <p className="whitespace-pre-line break-words text-sm text-ink-soft">{product.description.trim()}</p>
            </div>
          )}
          <HelpBlock compact />
        </section>
      </div>
    </div>
  );
}

// Швидкий перегляд товару
export default function ProductModal() {
  const { activeModalProduct: product, setActiveModalProduct } = useCart();
  const close = () => setActiveModalProduct(null);

  return (
    <Dialog
      open={Boolean(product)}
      onClose={close}
      label={product?.title || 'Товар'}
      className="thin-scrollbar h-dvh w-full md:m-auto md:h-fit md:max-w-dialog md:overflow-hidden md:rounded-tile"
    >
      {product && (
        <div className="relative">
          <div className="sticky top-0 z-20 flex h-0 justify-end px-3">
            <button type="button" onClick={close} aria-label="Закрити" className="btn-icon mt-3 shrink-0">
              <X size={24} />
            </button>
          </div>
          <ProductDetails key={product.id} product={product} onClose={close} />
        </div>
      )}
    </Dialog>
  );
}
