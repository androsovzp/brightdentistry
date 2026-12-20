import Link from 'next/link';
import Seo from '@/components/Seo';
import ProductCard from '@/components/ProductCard';
import EmptyState from '@/components/ui/EmptyState';
import { getHits } from '@/lib/data';

export function getStaticProps() {
  return { props: { hits: getHits(4) } };
}

export default function NotFoundPage({ hits }) {
  return (
    <>
      <Seo title="Сторінку не знайдено" />
      <div className="container-page space-y-8 py-6">
        <EmptyState title="Такої сторінки немає" image="brushes" as="h1">
          <p className="text-ink-soft">Можливо, її перенесли. Загляньте в каталог — там усе, що є в магазині.</p>
          <Link href="/catalog" className="btn-primary">Перейти в каталог</Link>
        </EmptyState>
        <section className="space-y-4">
          <h2 className="heading-2">Популярне</h2>
          <div className="product-grid">
            {hits.map((product) => <ProductCard key={product.id} product={product} />)}
          </div>
        </section>
      </div>
    </>
  );
}
