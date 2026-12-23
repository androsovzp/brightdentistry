import '@fontsource/manrope/500.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import '@/styles/globals.css';
import Head from 'next/head';
import { CartProvider } from '@/lib/store';
import { INSTAGRAM, PHONE, SITE_URL } from '@/lib/site';
import Layout from '@/components/Layout';

const STORE_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Store',
  name: 'Bright Dentistry',
  url: SITE_URL,
  image: `${SITE_URL}/images/og-shop.png`,
  description: 'Магазин засобів для догляду за зубами клініки Bright Dentistry у Вінниці.',
  address: {
    '@type': 'PostalAddress',
    streetAddress: 'вул. Івана Богуна, 2',
    addressLocality: 'Вінниця',
    addressCountry: 'UA',
  },
  telephone: PHONE.e164,
  openingHours: ['Mo-Fr 09:00-19:00', 'Sa-Su 09:00-16:00'],
  sameAs: [INSTAGRAM.href],
};

export default function App({ Component, pageProps }) {
  return (
    <CartProvider>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#FFFFFF" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Bright Dentistry" />
        <meta property="og:locale" content="uk_UA" />
        <meta key="og:image" property="og:image" content={`${SITE_URL}/images/og-shop.png`} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <link rel="icon" href="/images/logo.svg" />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(STORE_SCHEMA) }} />
      </Head>
      <Layout>
        <Component {...pageProps} />
      </Layout>
    </CartProvider>
  );
}
