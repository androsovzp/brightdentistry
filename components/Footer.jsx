import Link from 'next/link';
import { categories, categoryHref } from '@/lib/categories';
import { ADDRESS, CLINIC_URL, HOURS, INSTAGRAM, MAP_URL, PHONE } from '@/lib/site';

const LINK = 'inline-flex min-h-tap items-center underline-offset-4 hover:underline';
const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer' };

export default function Footer() {
  return (
    <footer className="mt-16 bg-pink-900 text-white">
      <div className="container-page grid gap-8 py-10 md:grid-cols-3">
        <div className="space-y-4">
          <img src="/images/logo.svg" alt="Bright Dentistry" width="115" height="48" loading="lazy" className="-ml-4 h-12 w-auto brightness-0 invert" />
          <p className="max-w-xs text-pink-100">Магазин засобів для догляду за зубами клініки Bright Dentistry у Вінниці.</p>
          <a href={CLINIC_URL} {...EXTERNAL} className={LINK}>Сайт клініки</a>
        </div>

        <nav aria-label="Каталог у підвалі">
          <p className="mb-1 text-h3">Каталог</p>
          <ul className="text-pink-100">
            {categories.map(({ name }) => (
              <li key={name}>
                <Link href={categoryHref(name)} className={LINK}>{name}</Link>
              </li>
            ))}
            <li><Link href="/price" className={LINK}>Прайс</Link></li>
          </ul>
        </nav>

        <div>
          <p className="mb-1 text-h3">Контакти</p>
          <ul className="text-pink-100">
            <li><a href={PHONE.href} className={`${LINK} font-extrabold text-white`}>{PHONE.label}</a></li>
            <li><a href={INSTAGRAM.href} {...EXTERNAL} className={LINK}>Instagram {INSTAGRAM.label}</a></li>
            <li><a href={MAP_URL} {...EXTERNAL} className={LINK}>{ADDRESS}</a></li>
            {HOURS.map(({ days, time }) => <li key={days}>{days} {time}</li>)}
          </ul>
        </div>
      </div>
      <div className="border-t border-pink-800">
        <p className="container-page py-4 text-small text-pink-200">© Bright Dentistry</p>
      </div>
    </footer>
  );
}
