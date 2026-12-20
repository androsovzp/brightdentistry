import Link from 'next/link';
import { useRouter } from 'next/router';
import { Check, X } from 'lucide-react';
import { categories, categoryHref } from '@/lib/categories';
import { countProducts } from '@/lib/format';
import { isOnSale } from '@/lib/productUtils';
import { searchIn } from '@/lib/search';
import { INSTAGRAM } from '@/lib/site';
import Breadcrumbs from './ui/Breadcrumbs';
import EmptyState from './ui/EmptyState';
import HelpBlock from './HelpBlock';
import ProductCard from './ProductCard';

const SORTS = {
  cheap: { label: 'Спочатку дешевші', compare: (a, b) => a.price - b.price },
  expensive: { label: 'Спочатку дорожчі', compare: (a, b) => b.price - a.price },
};

// Спільний екран каталогу й категорії. Пошук, сортування й фільтри зберігаються в адресі.
export default function CatalogView({ category = null, products }) {
  const { query, pathname, replace } = useRouter();
  const search = typeof query.search === 'string' ? query.search.trim() : '';
  const sort = SORTS[query.sort] ? query.sort : '';

  const setParam = (name, value) => {
    const next = { ...query, [name]: value };
    if (!value) delete next[name];
    replace({ pathname, query: next }, undefined, { shallow: true, scroll: false });
  };

  // Перемикачі є лише тоді, коли вони щось змінюють
  const toggles = [
    { name: 'sale', label: 'Акції', test: isOnSale },
    { name: 'stock', label: 'В наявності', test: (p) => p.inStock },
  ].filter(({ name, test }) => {
    const matches = products.filter(test).length;
    return query[name] || (matches > 0 && matches < products.length);
  });

  let shown = searchIn(products, search);
  toggles.forEach(({ name, test }) => {
    if (query[name]) shown = shown.filter(test);
  });
  if (sort) shown = [...shown].sort(SORTS[sort].compare);

  const title = category?.name || 'Каталог';

  return (
    <div className="container-page space-y-6 py-4 md:py-6">
      <div>
        <Breadcrumbs
          items={[
            { label: 'Головна', href: '/' },
            ...(category ? [{ label: 'Каталог', href: '/catalog' }] : []),
            { label: title },
          ]}
        />
        <h1 className="heading-1">{search ? `Пошук: «${search}»` : title}</h1>
        {category?.description && !search && <p className="mt-2 max-w-2xl text-ink-soft">{category.description}</p>}
      </div>

      <nav aria-label="Категорії каталогу" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:px-0">
        <Link href="/catalog" aria-current={category || search ? undefined : 'page'} className="chip shrink-0">Усі товари</Link>
        {categories.map(({ name }) => (
          <Link key={name} href={categoryHref(name)} aria-current={name === category?.name ? 'page' : undefined} className="chip shrink-0">
            {name}
          </Link>
        ))}
      </nav>

      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto font-bold" role="status">{countProducts(shown.length)}</p>
        {search && (
          <button type="button" className="chip-active" onClick={() => setParam('search', '')} aria-label={`Скинути пошук «${search}»`}>
            «{search}» <X size={20} aria-hidden="true" />
          </button>
        )}
        {toggles.map(({ name, label }) => (
          <button key={name} type="button" className="chip" aria-pressed={Boolean(query[name])} onClick={() => setParam(name, query[name] ? '' : '1')}>
            {query[name] && <Check size={20} aria-hidden="true" />}
            {label}
          </button>
        ))}
        <label className="flex items-center gap-2">
          <span className="sr-only">Сортування</span>
          <select value={sort} onChange={(e) => setParam('sort', e.target.value)} className="field w-auto rounded-full text-sm font-bold">
            <option value="">За замовчуванням</option>
            {Object.entries(SORTS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>

      {shown.length > 0 ? (
        <div className="product-grid">
          {shown.map((product) => <ProductCard key={product.id} product={product} headingLevel="h2" />)}
        </div>
      ) : (
        <EmptyState title="Нічого не знайшли">
          <p className="max-w-md text-ink-soft">Спробуйте іншу назву чи бренд або напишіть нам — підкажемо, що є.</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/catalog" className="btn-primary">Показати всі товари</Link>
            <a href={INSTAGRAM.href} target="_blank" rel="noopener noreferrer" className="btn-secondary">Написати нам</a>
          </div>
        </EmptyState>
      )}

      <HelpBlock />
    </div>
  );
}
