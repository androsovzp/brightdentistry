import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Instagram, Menu, Phone, Search, ShoppingBag, X } from 'lucide-react';
import { useCart } from '@/lib/store';
import { categories, categoryHref } from '@/lib/categories';
import { ADDRESS, HOURS, INSTAGRAM, PHONE } from '@/lib/site';
import { countProducts } from '@/lib/format';
import Dialog from './ui/Dialog';
import SearchBox from './SearchBox';

const NAV = [
  ...categories.map(({ name }) => ({ label: name, href: categoryHref(name) })),
  { label: 'Прайс', href: '/price' },
];
const BARE_ICON =
  'relative flex h-tap w-tap items-center justify-center rounded-full text-ink hover:bg-pink-50 hover:text-pink-700';

// Адресу міг набрати хтось із помилкою в %-коді — тоді порівнюємо як є
function decodePath(url) {
  const path = url.split(/[?#]/)[0];
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function DialogTitle({ children, onClose }) {
  return (
    <div className="flex items-center justify-between">
      <p className="text-h2-m">{children}</p>
      <button type="button" onClick={onClose} aria-label="Закрити" className="btn-icon">
        <X size={24} />
      </button>
    </div>
  );
}

export default function Header() {
  const { asPath } = useRouter();
  const { totalCount, setIsCartOpen } = useCart();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const path = decodePath(asPath);
  const current = (href) => (decodePath(href) === path ? 'page' : undefined);

  return (
    <header className="sticky top-0 z-40 border-b border-ink-line bg-white">
      <div className="container-page flex h-header-m items-center gap-1 md:h-header-d md:gap-6">
        <Link href="/" className="mr-auto flex min-h-tap shrink-0 items-center md:mr-0">
          <img src="/images/logo.svg" alt="Bright Dentistry — на головну" width="96" height="40" className="-ml-3 h-10 w-auto md:-ml-4 md:h-12" />
        </Link>

        <div className="hidden flex-1 md:block">
          <SearchBox inline />
        </div>

        <a href={PHONE.href} className="hidden min-h-tap items-center gap-2 whitespace-nowrap font-extrabold hover:text-pink-700 xl:flex">
          <Phone size={20} aria-hidden="true" /> {PHONE.label}
        </a>

        <button type="button" onClick={() => setSearchOpen(true)} aria-label="Пошук" className={`${BARE_ICON} md:hidden`}>
          <Search size={24} />
        </button>
        <button
          type="button"
          onClick={() => setIsCartOpen(true)}
          aria-label={totalCount ? `Кошик, ${countProducts(totalCount)}` : 'Кошик порожній'}
          className={BARE_ICON}
        >
          <ShoppingBag size={24} />
          {totalCount > 0 && (
            <span className="absolute right-0 top-0 flex h-5 min-w-5 items-center justify-center rounded-full bg-pink-600 px-1 text-micro text-white">
              {totalCount}
            </span>
          )}
        </button>
        <button type="button" onClick={() => setMenuOpen(true)} aria-label="Меню" className={`${BARE_ICON} -mr-2 md:hidden`}>
          <Menu size={24} />
        </button>
      </div>

      <nav aria-label="Категорії" className="hidden border-t border-ink-line md:block">
        <ul className="container-page no-scrollbar flex h-12 items-center gap-6 overflow-x-auto xl:gap-8">
          {NAV.map(({ label, href }) => (
            <li key={href}>
              <Link
                href={href}
                aria-current={current(href)}
                className="flex min-h-tap items-center whitespace-nowrap text-sm font-bold hover:text-pink-700 aria-[current=page]:text-pink-600"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <Dialog open={searchOpen} onClose={() => setSearchOpen(false)} label="Пошук товарів" className="h-dvh w-full">
        <div className="space-y-3 p-4">
          <DialogTitle onClose={() => setSearchOpen(false)}>Пошук</DialogTitle>
          <SearchBox onDone={() => setSearchOpen(false)} />
        </div>
      </Dialog>

      <Dialog open={menuOpen} onClose={() => setMenuOpen(false)} label="Меню" className="ml-auto h-dvh w-full max-w-drawer">
        <div className="flex min-h-full flex-col gap-3 p-4">
          <DialogTitle onClose={() => setMenuOpen(false)}>Меню</DialogTitle>
          <nav aria-label="Меню">
            <ul className="divide-y divide-ink-line">
              {[{ label: 'Увесь каталог', href: '/catalog' }, ...NAV].map(({ label, href }) => (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={current(href)}
                    onClick={() => setMenuOpen(false)}
                    className="flex min-h-12 items-center text-body-strong hover:text-pink-700 aria-[current=page]:text-pink-600"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="mt-auto space-y-3 pt-3">
            <a href={PHONE.href} className="btn-primary w-full">
              <Phone size={20} aria-hidden="true" /> {PHONE.label}
            </a>
            <a href={INSTAGRAM.href} target="_blank" rel="noopener noreferrer" className="btn-secondary w-full">
              <Instagram size={20} aria-hidden="true" /> Написати в Instagram
            </a>
            <p className="text-small text-ink-soft">
              {ADDRESS}
              {HOURS.map(({ days, time }) => (
                <span key={days} className="block">{days} {time}</span>
              ))}
            </p>
          </div>
        </div>
      </Dialog>
    </header>
  );
}
