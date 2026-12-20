import Seo from '@/components/Seo';
import CatalogView from '@/components/CatalogView';
import { getProductsByCategory } from '@/lib/data';
import { categories, categoryHref } from '@/lib/categories';

export function getStaticPaths() {
  return {
    paths: categories.map(({ name }) => ({ params: { category: name } })),
    fallback: false,
  };
}

export function getStaticProps({ params }) {
  return {
    props: {
      category: categories.find(({ name }) => name === params.category),
      products: getProductsByCategory(params.category),
    },
  };
}

export default function CategoryPage({ category, products }) {
  return (
    <>
      <Seo title={category.name} description={category.description} path={categoryHref(category.name)} />
      <CatalogView key={category.name} category={category} products={products} />
    </>
  );
}
