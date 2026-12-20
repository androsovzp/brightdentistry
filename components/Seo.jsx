import Head from 'next/head';
import { SITE_URL } from '@/lib/site';

const NAME = 'Bright Dentistry';

// Заголовок, опис і картка для соцмереж. Без path сторінка не індексується (оформлення, 404).
export default function Seo({ title, description, path, image }) {
  const fullTitle = title ? `${title} — ${NAME}` : `${NAME} — магазин засобів для догляду за зубами, Вінниця`;
  return (
    <Head>
      <title>{fullTitle}</title>
      <meta key="og:title" property="og:title" content={fullTitle} />
      {description && <meta key="description" name="description" content={description} />}
      {description && <meta key="og:description" property="og:description" content={description} />}
      {image && <meta key="og:image" property="og:image" content={new URL(image, SITE_URL).href} />}
      {path ? (
        <>
          <link key="canonical" rel="canonical" href={`${SITE_URL}${path}`} />
          <meta key="og:url" property="og:url" content={`${SITE_URL}${path}`} />
        </>
      ) : (
        <meta key="robots" name="robots" content="noindex" />
      )}
    </Head>
  );
}
