import Seo from '@/components/Seo';
import CatalogView from '@/components/CatalogView';
import { getProducts } from '@/lib/data';

export default function CatalogPage() {
  return (
    <>
      <Seo
        title="Каталог"
        description="Зубні пасти, щітки, ополіскувачі та засоби для догляду за порожниною рота. Доставка Новою Поштою або самовивіз у Вінниці."
        path="/catalog"
      />
      <CatalogView products={getProducts()} />
    </>
  );
}
