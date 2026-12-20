import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Plus } from 'lucide-react';
import { useCart } from '@/lib/store';
import { INSTAGRAM } from '@/lib/site';
import { productHref } from '@/lib/productUtils';
import Price from './ui/Price';
import ProductBadges from './ui/ProductBadges';
import ProductImage from './ui/ProductImage';

const ADDED_MS = 1500;

// Кругла кнопка «+», яка на мить стає галочкою після додавання
export function AddButton({ product }) {
  const { addToCart } = useCart();
  const [addedAt, setAddedAt] = useState(0);

  useEffect(() => {
    if (!addedAt) return undefined;
    const timer = setTimeout(() => setAddedAt(0), ADDED_MS);
    return () => clearTimeout(timer);
  }, [addedAt]);

  return (
    <button
      type="button"
      onClick={() => {
        addToCart(product);
        setAddedAt(Date.now());
      }}
      aria-label={addedAt ? 'Додано в кошик' : `Додати в кошик: ${product.title}`}
      className={`relative z-10 flex h-tap w-tap shrink-0 items-center justify-center rounded-full text-white transition-colors duration-fast ${
        addedAt ? 'animate-pop bg-success' : 'bg-pink-600 hover:bg-pink-700 active:bg-pink-800'
      }`}
    >
      {addedAt ? <Check size={24} /> : <Plus size={24} />}
    </button>
  );
}

export function AskButton({ className = '' }) {
  return (
    <a href={INSTAGRAM.href} target="_blank" rel="noopener noreferrer" className={`btn-secondary ${className}`}>
      Уточнити наявність
    </a>
  );
}

export default function ProductCard({ product, headingLevel: Heading = 'h3' }) {
  const { title, code, image, inStock } = product;

  return (
    <article className="product-card">
      <div className={`product-photo ${inStock ? '' : 'opacity-45'}`}>
        <ProductImage src={image} />
      </div>
      <ProductBadges product={product} className="absolute left-2 top-2" />

      <div className="flex flex-1 flex-col gap-2 p-3">
        <Heading className="product-title" title={title}>
          {/* Уся картка відкриває товар; кнопки лежать вище */}
          <Link
            href={productHref(product)}
            prefetch={false}
            className="block after:absolute after:inset-0 after:rounded-card hover:text-pink-700"
          >
            <span className="line-clamp-3 md:line-clamp-2">{title}</span>
          </Link>
        </Heading>
        <div className="mt-auto flex min-h-tap items-center justify-between gap-2">
          <Price product={product} />
          {inStock && <AddButton product={product} />}
        </div>
        {!inStock && <AskButton className="btn-sm relative z-10 w-full whitespace-normal px-2 text-center" />}
        <p className="text-micro text-ink-muted">Код {code}</p>
      </div>
    </article>
  );
}
