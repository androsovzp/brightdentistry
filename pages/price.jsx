import { useState } from 'react';
import { Printer, Search } from 'lucide-react';
import Seo from '@/components/Seo';
import HelpBlock from '@/components/HelpBlock';
import { AddButton } from '@/components/ProductCard';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import EmptyState from '@/components/ui/EmptyState';
import Price from '@/components/ui/Price';
import ProductBadges from '@/components/ui/ProductBadges';
import ProductImage from '@/components/ui/ProductImage';
import { getProducts, searchProducts } from '@/lib/data';
import { categories } from '@/lib/categories';
import { getProductCategories, productInCategory } from '@/lib/productUtils';
import { countProducts } from '@/lib/format';
import { ADDRESS, PHONE, SITE_URL } from '@/lib/site';
import { useCart } from '@/lib/store';

const OTHER = 'Інше';

// Товар із кількох категорій показуємо один раз — у першій із них
function groupByCategory(products) {
  const groups = categories.map(({ name }) => ({ name, items: [] }));
  const other = { name: OTHER, items: [] };
  products.forEach((product) => {
    const first = getProductCategories(product)[0];
    const group = groups.find(({ name }) => first && productInCategory({ category: first }, name));
    (group || other).items.push(product);
  });
  return [...groups, other].filter(({ items }) => items.length > 0);
}

function PriceRow({ product }) {
  const { setActiveModalProduct } = useCart();
  return (
    <li className="relative flex items-center gap-3 px-3 py-2 hover:bg-pink-50 md:px-4 print:break-inside-avoid print:px-0 print:py-1">
      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-thumb border border-ink-line bg-white p-1 print:hidden">
        <ProductImage src={product.image} compact />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="text-card-title">
          <button type="button" onClick={() => setActiveModalProduct(product)} className="text-left after:absolute after:inset-0 hover:text-pink-700">
            {product.title}
          </button>
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-micro text-ink-muted">Код {product.code}</span>
          <ProductBadges product={product} />
        </div>
      </div>
      <Price product={product} size="sm" className="shrink-0 flex-col items-end" />
      <span className="flex w-tap shrink-0 justify-end print:hidden">{product.inStock && <AddButton product={product} />}</span>
    </li>
  );
}

export default function PricePage() {
  const [query, setQuery] = useState('');
  const products = query.trim() ? searchProducts(query) : getProducts();
  const groups = groupByCategory(products);

  return (
    <>
      <Seo title="Прайс" description="Ціни на всі засоби для догляду за зубами в магазині Bright Dentistry, Вінниця." path="/price" />

      <div className="container-page space-y-6 py-4 md:py-6">
        <div>
          <Breadcrumbs items={[{ label: 'Головна', href: '/' }, { label: 'Прайс' }]} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="heading-1">Прайс</h1>
            <button type="button" onClick={() => window.print()} className="btn-secondary btn-sm hidden md:inline-flex print:hidden">
              <Printer size={20} aria-hidden="true" /> Надрукувати
            </button>
          </div>
          <p className="hidden print:block">Bright Dentistry · {ADDRESS} · {PHONE.label} · {SITE_URL.replace('https://', '')}</p>
        </div>

        <div className="space-y-3 print:hidden">
          <div className="relative max-w-xl">
            <Search size={20} aria-hidden="true" className="pointer-events-none absolute left-4 top-3.5 text-ink-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Пошук у прайсі"
              placeholder="Назва, бренд або код"
              className="field rounded-full pl-11"
            />
          </div>
          <nav aria-label="Розділи прайсу" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:px-0">
            {groups.map(({ name, items }) => (
              <a key={name} href={`#${encodeURIComponent(name)}`} className="chip shrink-0">
                {name} <span className="text-micro text-ink-muted">{items.length}</span>
              </a>
            ))}
          </nav>
          <p className="sr-only" role="status">{countProducts(products.length)}</p>
        </div>

        {groups.length === 0 && (
          <EmptyState title="Нічого не знайшли">
            <button type="button" onClick={() => setQuery('')} className="btn-secondary">Показати весь прайс</button>
          </EmptyState>
        )}
        {groups.map(({ name, items }) => (
          <section key={name} id={name} className="scroll-mt-header-full space-y-3 md:pt-4">
            <h2 className="heading-2">{name}</h2>
            <ul className="divide-y divide-ink-line overflow-hidden rounded-card bg-white shadow-card print:overflow-visible print:shadow-none">
              {items.map((product) => <PriceRow key={product.id} product={product} />)}
            </ul>
          </section>
        ))}

        <HelpBlock />
      </div>
    </>
  );
}
