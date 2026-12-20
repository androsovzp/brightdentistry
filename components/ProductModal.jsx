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
    <div className="min-w-0 space-y-3" onKeyDown={handleKeyDown}>
      <div className="relative flex aspect-product items-center justify-center rounded-card border border-ink-line bg-white p-6">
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
        <ul className="no-scrollbar flex gap-2 overflow-x-auto p-1">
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
    <div className="grid gap-6 p-4 pt-16 md:grid-cols-2 md:p-8 md:pt-16">
      <Gallery images={images} title={product.title} />

      <div className="min-w-0 space-y-4">
        <ProductBadges product={product} />
        <div className="space-y-1">
          <h2 className="heading-2">{product.title}</h2>
          <p className="text-small text-ink-muted">Код {product.code}</p>
        </div>
        <Price product={product} size="lg" />

        {product.inStock ? (
          <>
            <p className="flex items-center gap-1.5 text-small font-bold text-success">
              <Check size={20} aria-hidden="true" /> В наявності
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <QuantityStepper value={quantity} onChange={setQuantity} label={product.title} />
              <button
                type="button"
                className="btn-primary flex-1"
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
          </>
        ) : (
          <AskButton className="w-full" />
        )}

        {product.description && (
          <section className="space-y-2 border-t border-ink-line pt-4">
            <h3 className="text-h3">Опис</h3>
            <p className="whitespace-pre-line break-words text-ink-soft">{product.description}</p>
          </section>
        )}
        <HelpBlock compact />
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
      className="h-dvh w-full md:m-auto md:h-fit md:max-h-screen md:max-w-4xl md:rounded-tile"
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
