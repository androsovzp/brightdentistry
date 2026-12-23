// Зображення товару для посилань у месенджерах і соцмережах: /api/og/51 → JPEG 1200×630.
// Малюється з даних каталогу на перший запит, далі віддається з кешу Vercel до наступного деплою.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import { getProducts } from '@/lib/data';
import { ogCategory, ogImageHref, ogTitle, ogVersion, productPhoto } from '@/lib/ogImage';

const SIZE = { width: 1200, height: 630 };
const PHOTO = 500;
const LOGO_WIDTH = 194.5;
const PINK = '#C61E8E';
const FALLBACK = '/images/og-shop.png';

const fromRoot = (...parts) => path.join(process.cwd(), ...parts);
const dataUri = (buffer) => `data:image/png;base64,${buffer.toString('base64')}`;

let assets;
function loadAssets() {
  assets ??= Promise.all([
    ...['cyrillic', 'latin'].flatMap((subset) =>
      [700, 800].map(async (weight) => ({
        name: `Manrope ${subset}`,
        weight,
        data: await readFile(fromRoot('node_modules/@fontsource/manrope/files', `manrope-${subset}-${weight}-normal.woff`)),
      }))
    ),
    readFile(fromRoot('public/images/logo-white.png')),
  ])
    .then((files) => ({ logo: dataUri(files.pop()), fonts: files }))
    .catch((error) => {
      assets = undefined;
      throw error;
    });
  return assets;
}

// Генератор не читає WebP, тому фото перетворюємо на PNG і заодно обрізаємо порожні поля
async function loadPhoto(src) {
  if (!src) return null;
  const root = fromRoot('public/images');
  const file = path.join(fromRoot('public'), src);
  if (!file.startsWith(root + path.sep)) return null;
  const white = await sharp(await readFile(file)).rotate().flatten({ background: '#FFFFFF' }).png().toBuffer();
  const { data, info } = await sharp(white)
    .trim({ background: '#FFFFFF', threshold: 12 })
    .resize({ width: PHOTO, height: PHOTO, fit: 'inside' })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { src: dataUri(data), width: info.width, height: info.height };
}

const titleSize = (title) => (title.length > 75 ? 44 : title.length > 50 ? 50 : 58);

function Card({ title, category, logo, photo }) {
  return (
    <div style={{ display: 'flex', width: '100%', height: '100%', background: PINK, color: '#FFFFFF', fontFamily: 'Manrope cyrillic, Manrope latin' }}>
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: 620, padding: '56px 44px 56px 64px' }}>
        <img src={logo} height={88} width={LOGO_WIDTH} />
        <div style={{ display: 'flex', fontSize: titleSize(title), fontWeight: 800, lineHeight: 1.14, letterSpacing: '-0.02em', textWrap: 'balance' }}>{title}</div>
        <div style={{ display: 'flex', fontSize: 28, fontWeight: 700 }}>{category}</div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 580, background: '#FFFFFF', borderRadius: '48px 0 0 48px' }}>
        {photo && <img src={photo.src} width={photo.width} height={photo.height} />}
      </div>
    </div>
  );
}

export default async function handler(req, res) {
  const product = getProducts().find((p) => String(p.code) === req.query.code);
  if (!product) return res.status(404).end();
  // Стара або вигадана версія веде на поточну, щоб не малювати ту саму картинку повторно
  if (req.query.v !== ogVersion(product)) return res.redirect(307, ogImageHref(product));

  try {
    const [{ logo, fonts }, photo] = await Promise.all([loadAssets(), loadPhoto(productPhoto(product))]);
    const card = <Card title={ogTitle(product)} category={ogCategory(product)} logo={logo} photo={photo} />;
    const png = Buffer.from(await new ImageResponse(card, { ...SIZE, fonts }).arrayBuffer());
    // Месенджери пропускають важкі картинки, а JPEG у кілька разів легший за PNG
    const jpeg = await sharp(png).jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toBuffer();
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=31536000');
    return res.send(jpeg);
  } catch (error) {
    console.error('og image', product.code, error);
    res.setHeader('Cache-Control', 'no-store');
    return res.redirect(307, FALLBACK);
  }
}
