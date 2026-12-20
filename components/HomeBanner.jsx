import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { useCart } from '@/lib/store';

const AUTOPLAY_MS = 5000;
const CONTROL = 'flex h-tap w-tap items-center justify-center rounded-full text-white hover:bg-white/20';

/**
 * Банери власниці: slides — [{ id, image, product }], клік відкриває товар.
 * Картинку показуємо повністю (object-contain): власниця завантажує банери різних пропорцій.
 */
export default function HomeBanner({ slides }) {
  const { setActiveModalProduct } = useCart();
  const scroller = useRef(null);
  const [active, setActive] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [hovered, setHovered] = useState(false);
  const count = slides.length;

  const go = (index) => {
    const el = scroller.current;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: ((index + count) % count) * el.clientWidth, behavior: reduced ? 'auto' : 'smooth' });
  };

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setStopped(true);
  }, []);

  useEffect(() => {
    if (count < 2 || stopped || hovered) return undefined;
    const timer = setTimeout(() => go(active + 1), AUTOPLAY_MS);
    return () => clearTimeout(timer);
  });

  if (count === 0) return null;

  return (
    <section
      aria-roledescription="карусель"
      aria-label="Акції та новинки"
      className="relative"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    >
      <ul
        ref={scroller}
        onScroll={(e) => setActive(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
        className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto rounded-tile bg-pink-100"
      >
        {slides.map(({ id, image, product }, i) => {
          const picture = (
            <img
              src={image}
              alt={product ? '' : `Банер ${i + 1}`}
              loading={i === 0 ? 'eager' : 'lazy'}
              className="h-full w-full object-contain"
            />
          );
          return (
            <li key={id} className="aspect-banner-d w-full shrink-0 snap-start">
              {product ? (
                <button type="button" onClick={() => setActiveModalProduct(product)} aria-label={`Відкрити товар: ${product.title}`} className="block h-full w-full rounded-tile">
                  {picture}
                </button>
              ) : (
                picture
              )}
            </li>
          );
        })}
      </ul>

      {count > 1 && (
        <div className="mx-auto mt-2 flex w-fit items-center rounded-full bg-ink/70 px-1 text-white md:absolute md:inset-x-0 md:bottom-4">
          <button type="button" onClick={() => go(active - 1)} aria-label="Попередній банер" className={CONTROL}><ChevronLeft size={20} /></button>
          <span className="px-1 text-micro tabular-nums">{active + 1} / {count}</span>
          <button type="button" onClick={() => setStopped(!stopped)} aria-label={stopped ? 'Увімкнути прокрутку' : 'Зупинити прокрутку'} className={CONTROL}>
            {stopped ? <Play size={20} /> : <Pause size={20} />}
          </button>
          <button type="button" onClick={() => go(active + 1)} aria-label="Наступний банер" className={CONTROL}><ChevronRight size={20} /></button>
        </div>
      )}
    </section>
  );
}
