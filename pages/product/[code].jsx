import { useState } from 'react';
import Head from 'next/head';
import { Check, ShoppingBag } from 'lucide-react';
import Gallery from '@/components/Gallery';
import HelpBlock from '@/components/HelpBlock';
import ProductCard, { AskButton } from '@/components/ProductCard';
import Seo from '@/components/Seo';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import Price from '@/components/ui/Price';
import ProductBadges from '@/components/ui/ProductBadges';
import QuantityStepper from '@/components/ui/QuantityStepper';
import { categoryHref } from '@/lib/categories';
import { getProducts, getSimilar } from '@/lib/data';
import { formatPrice } from '@/lib/format';
import { ogImageHref } from '@/lib/ogImage';
import { getProductCategories, productHref } from '@/lib/productUtils';
import { SITE_URL } from '@/lib/site';
import { useCart } from '@/lib/store';

const SIMILAR = 4;
const SNIPPET_LENGTH = 160;

export function getStaticPaths() {
  return {
    paths: getProducts().map((product) => ({ params: { code: String(product.code) } })),
    fallback: false,
  };
}

export function getStaticProps({ params }) {
  const product = getProducts().find((p) => String(p.code) === params.code);
  return { props: { product, similar: getSimilar(product, SIMILAR), ogImage: ogImageHref(product) } };
}

function snippet(text) {
  const line = (text || '').replace(/\s+/g, ' ').trim();
  return line.length > SNIPPET_LENGTH ? `${line.slice(0, SNIPPET_LENGTH).replace(/\s\S*$/, '')}…` : line;
}

// Дані для Google: ціна й наявність у результатах пошуку
function productSchema(product, images) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.title,
    sku: String(product.code),
    image: images.map((src) => new URL(src, SITE_URL).href),
    description: snippet(product.description) || product.title,
    offers: {
      '@type': 'Offer',
      url: `${SITE_URL}${productHref(product)}`,
      price: product.price,
      priceCurrency: 'UAH',
      availability: `https://schema.org/${product.inStock ? 'InStock' : 'OutOfStock'}`,
    },
  };
  return JSON.stringify(schema).replace(/</g, '\\u003c');
}

function BuyBox({ product }) {
  const { addToCart } = useCart();
  const [quantity, setQuantity] = useState(1);

  if (!product.inStock) return <AskButton className="w-full md:w-auto" />;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <QuantityStepper value={quantity} onChange={setQuantity} label={product.title} />
        <button type="button" onClick={() => addToCart(product, quantity)} className="btn-primary min-w-0 max-w-sm flex-1 px-4">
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
  );
}

export default function ProductPage({ product, similar, ogImage }) {
  const photos = [...new Set((product.images || []).filter(Boolean))];
  const images = photos.length ? photos : [product.image].filter(Boolean);
  const category = getProductCategories(product)[0];

  return (
    <>
      <Seo title={product.title} description={snippet(product.description)} path={productHref(product)} image={ogImage} />
      <Head>
        <script key="product" type="application/ld+json" dangerouslySetInnerHTML={{ __html: productSchema(product, images) }} />
      </Head>

      <div className="container-page space-y-12 py-4 md:py-6">
        <div className="space-y-2">
          <Breadcrumbs
            items={[
              { label: 'Головна', href: '/' },
              { label: 'Каталог', href: '/catalog' },
              ...(category ? [{ label: category, href: categoryHref(category) }] : []),
              { label: product.title },
            ]}
          />

          <div className="grid items-start gap-6 md:grid-cols-2 md:gap-8 xl:gap-12">
            <div className="min-w-0 md:sticky md:top-36">
              <Gallery key={product.id} images={images.length ? images : [null]} title={product.title} />
            </div>

            <div className="min-w-0 space-y-6">
              <div className="space-y-4">
                <ProductBadges product={product} />
                <div className="space-y-1">
                  <h1 className="heading-1">{product.title}</h1>
                  <p className="text-small text-ink-muted">Код {product.code}</p>
                </div>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                  <Price product={product} size="lg" />
                  {product.inStock && (
                    <p className="flex items-center gap-1.5 text-small font-bold text-success">
                      <Check size={20} aria-hidden="true" /> В наявності
                    </p>
                  )}
                </div>
                <BuyBox key={product.id} product={product} />
                <p className="text-small text-ink-soft">Доставка Новою Поштою за тарифами перевізника або самовивіз у Вінниці.</p>
              </div>

              {product.description && (
                <section className="space-y-2 border-t border-ink-line pt-6">
                  <h2 className="heading-2">Опис</h2>
                  <p className="whitespace-pre-line break-words text-ink-soft">{product.description.trim()}</p>
                </section>
              )}
              <HelpBlock compact />
            </div>
          </div>
        </div>

        {similar.length > 0 && (
          <section className="space-y-4">
            <h2 className="heading-2">Ще в цій категорії</h2>
            <div className="product-grid">
              {similar.map((item) => <ProductCard key={item.id} product={item} />)}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
