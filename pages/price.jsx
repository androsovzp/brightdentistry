import React, { useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import ProductCard from '@/components/ProductCard';
import { useCart } from '@/lib/store';
import { getProducts, getCategories, searchProducts } from '@/lib/data';
import { productInCategory, getDiscountPercent, getDiscountLabel, isOnSale } from '@/lib/productUtils';
import {
  ShieldCheck,
  Stethoscope,
  Truck,
  Store,
  Search,
  ShoppingBag,
  Phone,
  Instagram,
  Printer,
  Flame,
  ArrowRight,
  X,
} from 'lucide-react';

const OTHER_CATEGORY = 'Інше';

export async function getStaticProps() {
  // `row` is an import artefact the page doesn't need
  const products = getProducts().map(({ row, ...p }) => p);
  return {
    props: {
      products,
      categoryNames: getCategories().map((c) => c.name),
    },
  };
}

const BENEFITS = [
  { Icon: ShieldCheck, title: '100% оригінал', text: 'Офіційний магазин стоматологічної клініки' },
  { Icon: Stethoscope, title: 'Підбір стоматологом', text: 'Порадимо засіб саме під ваші зуби та ясна' },
  { Icon: Truck, title: 'Нова Пошта', text: 'Відправляємо по всій Україні' },
  { Icon: Store, title: 'Самовивіз у Вінниці', text: 'вул. Івана Богуна, 2 — оплата при отриманні' },
];

function sectionId(name) {
  return `cat-${encodeURIComponent(name)}`;
}

function PriceRow({ product }) {
  const { addToCart, setActiveModalProduct } = useCart();
  const discount = getDiscountPercent(product);

  return (
    <div className="flex items-center gap-3 sm:gap-4 py-3 px-3 sm:px-4 hover:bg-rose-50/50 rounded-2xl transition-colors break-inside-avoid">
      <button
        type="button"
        onClick={() => setActiveModalProduct(product)}
        className="w-12 h-12 sm:w-14 sm:h-14 shrink-0 bg-white rounded-xl border border-rose-100 p-1 flex items-center justify-center print:hidden"
      >
        <img
          src={product.image || '/images/products/placeholder.webp'}
          alt=""
          loading="lazy"
          className="max-w-full max-h-full object-contain"
          onError={(e) => {
            e.target.src = '/images/products/placeholder.webp';
          }}
        />
      </button>

      <div className="flex-1 min-w-0">
        <button
          type="button"
          onClick={() => setActiveModalProduct(product)}
          className="text-left text-xs sm:text-sm font-semibold text-slate-800 hover:text-brand-600 leading-snug line-clamp-2 print:line-clamp-none"
        >
          {product.title}
        </button>
        <div className="flex items-center gap-2 mt-0.5 text-[10px] sm:text-[11px] text-slate-400 font-semibold">
          <span>Код: {product.code}</span>
          {!product.inStock && <span className="text-slate-500 bg-slate-100 px-1.5 rounded">немає в наявності</span>}
        </div>
      </div>

      <div className="text-right shrink-0">
        {discount > 0 && (
          <div className="flex items-center justify-end gap-1.5">
            <span className="text-[10px] sm:text-xs text-slate-400 line-through font-semibold">{product.oldPrice} грн</span>
            <span className="text-[10px] font-extrabold text-white bg-rose-600 px-1.5 py-0.5 rounded-full">{getDiscountLabel(product)}</span>
          </div>
        )}
        <div
          className={`font-heading font-extrabold text-sm sm:text-lg whitespace-nowrap ${
            discount > 0 ? 'text-rose-600' : 'text-slate-900'
          }`}
        >
          {product.priceFormatted}
        </div>
      </div>

      <button
        type="button"
        onClick={() => addToCart(product, 1)}
        disabled={!product.inStock}
        title={product.inStock ? 'Додати в кошик' : 'Немає в наявності'}
        className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-full bg-brand-600 hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-400 text-white flex items-center justify-center shadow-sm transition-all active:scale-95 print:hidden"
      >
        <ShoppingBag className="w-4 h-4" />
      </button>
    </div>
  );
}

export default function PricePage({ products, categoryNames }) {
  const [query, setQuery] = useState('');
  const listRef = useRef(null);

  // Results shrink while typing — bring the top of the list back into view if it scrolled away
  const handleQueryChange = (value) => {
    setQuery(value);
    if (listRef.current && listRef.current.getBoundingClientRect().top < 0) {
      listRef.current.scrollIntoView({ block: 'start' });
    }
  };

  const saleProducts = useMemo(() => products.filter(isOnSale), [products]);
  const inStockPrices = products.filter((p) => p.inStock && p.price > 0).map((p) => p.price);
  const minPrice = inStockPrices.length ? Math.min(...inStockPrices) : 0;

  // Products in several categories appear in each of them; anything left over goes to "Інше"
  const sections = useMemo(() => {
    const matchedIds = query.trim() ? new Set(searchProducts(query).map((p) => p.id)) : null;
    const visible = matchedIds ? products.filter((p) => matchedIds.has(p.id)) : products;

    const result = categoryNames.map((name) => ({
      name,
      items: visible.filter((p) => productInCategory(p, name)),
    }));
    const leftovers = visible.filter((p) => !categoryNames.some((name) => productInCategory(p, name)));
    if (leftovers.length > 0) result.push({ name: OTHER_CATEGORY, items: leftovers });

    return result.filter((s) => s.items.length > 0);
  }, [products, categoryNames, query]);

  const foundCount = sections.reduce((acc, s) => acc + s.items.length, 0);

  return (
    <>
      <Head>
        <title>Прайс — Bright Dentistry | Зубні пасти, щітки та засоби догляду (Вінниця)</title>
        <meta
          name="description"
          content={`Актуальний прайс магазину стоматологічної клініки Bright Dentistry: ${products.length} засобів догляду за зубами від ${minPrice} грн. Оригінал, підбір стоматологом, доставка Новою Поштою.`}
        />
        <meta property="og:title" content="Прайс Bright Dentistry — догляд за усмішкою від стоматологів" />
        <meta
          property="og:description"
          content={`${products.length} оригінальних засобів догляду від ${minPrice} грн. Доставка по Україні та самовивіз у Вінниці.`}
        />
      </Head>

      <div className="pb-16 space-y-10">
        {/* 1. Hero */}
        <section className="relative overflow-hidden bg-gradient-to-br from-brand-600 via-pink-500 to-rose-400 text-white print:bg-none print:text-slate-900">
          <div className="absolute -top-24 -right-24 w-96 h-96 bg-white/10 rounded-full blur-3xl pointer-events-none print:hidden" />
          <div className="absolute -bottom-32 -left-20 w-96 h-96 bg-rose-300/30 rounded-full blur-3xl pointer-events-none print:hidden" />

          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 space-y-6">
            <span className="inline-flex items-center gap-2 bg-white/15 border border-white/30 px-3.5 py-1 rounded-full text-xs font-bold backdrop-blur-sm print:hidden">
              🦷 Ціни актуальні · магазин стоматологічної клініки
            </span>

            <h1 className="font-heading font-extrabold text-3xl sm:text-5xl leading-tight tracking-tight max-w-3xl">
              Прайс на догляд, який радять <span className="underline decoration-white/50 underline-offset-8">стоматологи</span>
            </h1>

            <p className="text-white/90 text-sm sm:text-base max-w-2xl leading-relaxed print:text-slate-600">
              Зубні пасти, щітки, ополіскувачі та засоби для мінералізації від магазину клініки Bright Dentistry.
              Оберіть зі списку або зателефонуйте — підберемо разом.
            </p>

            <div className="flex flex-wrap gap-3 print:hidden">
              <div className="bg-white/15 border border-white/25 rounded-2xl px-4 py-2.5 backdrop-blur-sm">
                <div className="font-heading font-extrabold text-2xl">{products.length}</div>
                <div className="text-[11px] text-white/80 font-semibold">товарів у прайсі</div>
              </div>
              <div className="bg-white/15 border border-white/25 rounded-2xl px-4 py-2.5 backdrop-blur-sm">
                <div className="font-heading font-extrabold text-2xl">від {minPrice} грн</div>
                <div className="text-[11px] text-white/80 font-semibold">мінімальна ціна</div>
              </div>
              {saleProducts.length > 0 && (
                <div className="bg-white text-rose-600 rounded-2xl px-4 py-2.5 shadow-md">
                  <div className="font-heading font-extrabold text-2xl">🔥 {saleProducts.length}</div>
                  <div className="text-[11px] font-bold">товарів зі знижкою</div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-3 pt-1 print:hidden">
              <a
                href={saleProducts.length > 0 ? '#sale' : '#price-list'}
                className="px-6 py-3 bg-white text-brand-700 hover:bg-rose-50 rounded-full font-bold text-sm flex items-center gap-2 shadow-md transition-all active:scale-95"
              >
                <span>{saleProducts.length > 0 ? 'Дивитись акції' : 'Дивитись прайс'}</span>
                <ArrowRight className="w-4 h-4" />
              </a>
              <a
                href="tel:+380732762627"
                className="px-6 py-3 bg-white/15 hover:bg-white/25 border border-white/40 rounded-full font-bold text-sm flex items-center gap-2 transition-all"
              >
                <Phone className="w-4 h-4" />
                <span>073 27 626 27</span>
              </a>
            </div>
          </div>
        </section>

        {/* 2. Benefits */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 print:hidden">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {BENEFITS.map(({ Icon, title, text }) => (
              <div key={title} className="bg-white rounded-3xl p-4 sm:p-5 border border-rose-100 shadow-2xs flex flex-col gap-2">
                <div className="w-10 h-10 rounded-2xl bg-rose-50 text-brand-600 flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <div className="font-heading font-bold text-sm text-slate-800">{title}</div>
                <div className="text-xs text-slate-500 leading-relaxed">{text}</div>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Sale products */}
        {saleProducts.length > 0 && (
          <section id="sale" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 scroll-mt-32 print:hidden">
            <div className="flex items-end justify-between gap-4 mb-5">
              <div>
                <h2 className="font-heading font-extrabold text-2xl sm:text-3xl text-slate-900 flex items-center gap-2">
                  <Flame className="w-7 h-7 text-rose-600" /> Акційні пропозиції
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-1">Найвигідніші ціни прямо зараз</p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {saleProducts.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          </section>
        )}

        {/* 4. Full price list */}
        <section id="price-list" ref={listRef} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 scroll-mt-32 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h2 className="font-heading font-extrabold text-2xl sm:text-3xl text-slate-900">Повний прайс</h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-1 print:hidden">
                Натисніть на назву, щоб побачити фото та опис
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="self-start sm:self-auto px-4 py-2 bg-white hover:bg-rose-50 border border-rose-200 text-slate-700 rounded-full text-xs font-bold flex items-center gap-1.5 print:hidden"
            >
              <Printer className="w-4 h-4" />
              <span>Роздрукувати прайс</span>
            </button>
          </div>

          {/* Sticky search + category jump links */}
          <div className="sticky top-[64px] md:top-[108px] z-20 bg-slate-50/95 backdrop-blur-sm py-3 -mx-4 px-4 sm:mx-0 sm:px-0 space-y-3 print:hidden">
            <div className="relative max-w-md">
              <input
                type="text"
                value={query}
                onChange={(e) => handleQueryChange(e.target.value)}
                placeholder="Знайти в прайсі: назва, бренд або код..."
                className="w-full pl-10 pr-10 py-2.5 bg-white border border-rose-200 rounded-full text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-400"
              />
              <Search className="w-4 h-4 text-brand-400 absolute left-3.5 top-3" />
              {query && (
                <button
                  type="button"
                  onClick={() => handleQueryChange('')}
                  aria-label="Очистити пошук"
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="flex gap-2 overflow-x-auto no-scrollbar">
              {sections.map((s) => (
                <a
                  key={s.name}
                  href={`#${sectionId(s.name)}`}
                  className="px-3.5 py-1.5 bg-white border border-rose-200 hover:border-brand-400 hover:text-brand-700 rounded-full text-xs font-bold text-slate-600 whitespace-nowrap transition-colors"
                >
                  {s.name} <span className="text-slate-400">({s.items.length})</span>
                </a>
              ))}
            </div>
          </div>

          {sections.length === 0 ? (
            <div className="bg-white rounded-3xl p-10 text-center border border-rose-100 space-y-3">
              <p className="text-sm font-semibold text-slate-600">За запитом «{query}» нічого не знайдено</p>
              <a href="tel:+380732762627" className="text-sm font-bold text-brand-600 hover:text-brand-700">
                Зателефонуйте — підкажемо: 073 27 626 27
              </a>
            </div>
          ) : (
            <>
              {query && (
                <p className="text-xs text-slate-500 font-semibold print:hidden">Знайдено позицій: {foundCount}</p>
              )}
              {sections.map((s) => (
                <div
                  key={s.name}
                  id={sectionId(s.name)}
                  className="bg-white rounded-3xl border border-rose-100 shadow-2xs p-2 sm:p-3 scroll-mt-56 print:shadow-none print:border-slate-300 print:break-inside-auto"
                >
                  <div className="flex items-center justify-between px-3 sm:px-4 pt-3 pb-2 border-b border-rose-50">
                    <h3 className="font-heading font-extrabold text-lg text-slate-900">{s.name}</h3>
                    <span className="text-xs font-bold text-slate-400">{s.items.length} поз.</span>
                  </div>
                  <div className="divide-y divide-rose-50">
                    {s.items.map((product) => (
                      <PriceRow key={product.id} product={product} />
                    ))}
                  </div>
                </div>
              ))}
            </>
          )}
        </section>

        {/* 5. Consultation CTA */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 print:hidden">
          <div className="bg-slate-900 rounded-3xl p-8 sm:p-10 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <h3 className="font-heading font-extrabold text-2xl sm:text-3xl">Не знаєте, що обрати?</h3>
              <p className="text-slate-300 text-sm leading-relaxed">
                Наші стоматологи підберуть пасту, щітку чи гель для мінералізації під вік і стан емалі. Пишіть в
                Instagram або телефонуйте.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 shrink-0">
              <a
                href="tel:+380732762627"
                className="px-6 py-3.5 bg-brand-600 hover:bg-brand-700 rounded-xl font-bold text-sm flex items-center justify-center gap-2"
              >
                <Phone className="w-4 h-4" />
                <span>073 27 626 27</span>
              </a>
              <a
                href="https://www.instagram.com/bright_dentistry.ua/"
                target="_blank"
                rel="noopener noreferrer"
                className="px-6 py-3.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl font-bold text-sm flex items-center justify-center gap-2"
              >
                <Instagram className="w-4 h-4" />
                <span>Написати в Instagram</span>
              </a>
              <Link
                href="/catalog"
                className="px-6 py-3.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl font-bold text-sm flex items-center justify-center gap-2"
              >
                <span>Каталог з фото</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
