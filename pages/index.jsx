import Link from 'next/link';
import { Clock, MapPin, Package, ShieldCheck, Store, Truck } from 'lucide-react';
import Seo from '@/components/Seo';
import HelpBlock from '@/components/HelpBlock';
import HomeBanner from '@/components/HomeBanner';
import ProductCard from '@/components/ProductCard';
import Hearts from '@/components/ui/Hearts';
import Mascot from '@/components/ui/Mascot';
import { getBannerSlides, getHits, getProducts } from '@/lib/data';
import { categories, categoryHref } from '@/lib/categories';
import { countProductsByCategory, isOnSale } from '@/lib/productUtils';
import { countProducts } from '@/lib/format';
import { ADDRESS, HOURS, MAP_URL } from '@/lib/site';

const HITS = 8;
const SALE_ITEMS = 8;

const BENEFITS = [
  { Icon: ShieldCheck, title: 'Оригінальні засоби', text: 'Curaprox, BioRepair, Vitis та інші' },
  { Icon: Truck, title: 'Нова Пошта', text: 'Відправляємо по Україні' },
  { Icon: Store, title: 'Самовивіз у Вінниці', text: 'Оплата при отриманні' },
  { Icon: Package, title: 'Підтвердимо дзвінком', text: 'Уточнимо замовлення телефоном' },
];

export function getStaticProps() {
  const products = getProducts();
  return {
    props: {
      slides: getBannerSlides(),
      hits: getHits(HITS),
      sale: products.filter((p) => isOnSale(p) && p.inStock).slice(0, SALE_ITEMS),
      counts: countProductsByCategory(products),
    },
  };
}

function SectionTitle({ children, href, linkText }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <h2 className="heading-2">{children}</h2>
      {href && <Link href={href} className="link flex min-h-tap shrink-0 items-center text-sm">{linkText}</Link>}
    </div>
  );
}

export default function Home({ slides, hits, sale, counts }) {
  return (
    <>
      <Seo
        description="Зубні пасти, щітки, ополіскувачі та гелі від клініки Bright Dentistry. Доставка Новою Поштою або самовивіз у Вінниці."
        path="/"
      />

      <div className="container-page space-y-12 py-4 md:space-y-16 md:py-6">
        <div className="space-y-4 md:space-y-6">
          <HomeBanner slides={slides} />

          <section className="relative overflow-hidden rounded-tile bg-pink-600 text-white">
            <Hearts className="absolute -right-4 top-0 hidden h-full w-auto opacity-60 xl:block" />
            <div className="relative grid items-center gap-6 p-6 md:grid-cols-2 md:p-10">
              <div className="space-y-4 md:space-y-6">
                <h1 className="text-h1 md:text-display">Яскравий догляд за усмішкою — просто</h1>
                <p>Пасти, щітки, ополіскувачі та гелі для дорослих і дітей.</p>
                <div className="flex flex-wrap gap-3">
                  <Link href="/catalog" className="btn-on-pink">Перейти в каталог</Link>
                  <Link href={categoryHref('Дитячі пасти')} className="btn-outline-on-pink">Для дітей</Link>
                </div>
              </div>
              <Mascot name="adults" className="mx-auto w-52 md:w-72" />
            </div>
          </section>

          <ul className="grid grid-cols-2 gap-4 py-2 xl:grid-cols-4">
            {BENEFITS.map(({ Icon, title, text }) => (
              <li key={title} className="flex flex-col gap-2 md:flex-row md:items-start md:gap-3">
                <Icon size={24} aria-hidden="true" className="shrink-0 text-pink-600" />
                <span>
                  <span className="block text-card-title">{title}</span>
                  <span className="block text-small text-ink-soft">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        {sale.length > 0 && (
          <section className="space-y-4">
            <SectionTitle href="/catalog?sale=1" linkText="Усі акції">Акції</SectionTitle>
            <div className="product-grid">
              {sale.map((product) => <ProductCard key={product.id} product={product} />)}
            </div>
          </section>
        )}

        <section className="space-y-4">
          <SectionTitle href="/catalog" linkText="Увесь каталог">Категорії</SectionTitle>
          <ul className="grid grid-cols-2 gap-2.5 md:grid-cols-3 md:gap-4">
            {categories.map(({ name, image }) => (
              <li key={name}>
                <Link
                  href={categoryHref(name)}
                  className="flex h-full flex-col gap-3 rounded-tile border-2 border-transparent bg-white p-3 shadow-card transition-shadow duration-base hover:border-pink-200 hover:shadow-raised"
                >
                  <span className="relative aspect-tile rounded-card bg-pink-50">
                    <img src={image} alt="" width="480" height="420" loading="lazy" className="absolute inset-0 h-full w-full object-contain p-2" />
                  </span>
                  <span className="px-1 pb-1">
                    <span className="block text-body-strong">{name}</span>
                    <span className="block text-small text-ink-soft">{countProducts(counts[name] || 0)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-4">
          <SectionTitle href="/catalog" linkText="Усі товари">Популярне</SectionTitle>
          <div className="product-grid">
            {hits.map((product) => <ProductCard key={product.id} product={product} />)}
          </div>
        </section>

        <HelpBlock />

        <section className="grid gap-4 rounded-tile bg-pink-100 p-6 md:grid-cols-2 md:items-center md:p-10">
          <div className="space-y-2">
            <h2 className="heading-2">Забрати самовивозом</h2>
            <p>Замовте на сайті, а ми зателефонуємо, коли все буде готове.</p>
          </div>
          <div className="space-y-3">
            <p className="flex gap-2 font-bold">
              <MapPin size={24} aria-hidden="true" className="shrink-0 text-pink-700" /> {ADDRESS}
            </p>
            <p className="flex gap-2">
              <Clock size={24} aria-hidden="true" className="shrink-0 text-pink-700" />
              <span>{HOURS.map(({ days, time }) => <span key={days} className="block">{days} {time}</span>)}</span>
            </p>
            <a href={MAP_URL} target="_blank" rel="noopener noreferrer" className="btn-secondary">Показати на карті</a>
          </div>
        </section>
      </div>
    </>
  );
}
