import React, { useState, useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCart } from '@/lib/store';

const AUTOPLAY_MS = 5000;

/**
 * HomeBanner — the owner's own banner images, rotating in a loop.
 * slides: [{ id, image, product }] — clicking a slide opens its product.
 */
export default function HomeBanner({ slides }) {
  const { setActiveModalProduct } = useCart();
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartX = useRef(null);
  const count = slides?.length || 0;

  const go = (index) => setActive((index + count) % count);

  useEffect(() => {
    if (count < 2 || paused) return undefined;
    const timer = setInterval(() => setActive((i) => (i + 1) % count), AUTOPLAY_MS);
    return () => clearInterval(timer);
  }, [count, paused, active]);

  if (count === 0) return null;

  const handleTouchEnd = (e) => {
    if (touchStartX.current === null) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(dx) > 40) go(active + (dx < 0 ? 1 : -1));
  };

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
      <div
        className="relative rounded-3xl overflow-hidden shadow-md bg-rose-50 group"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onTouchStart={(e) => {
          touchStartX.current = e.touches[0].clientX;
        }}
        onTouchEnd={handleTouchEnd}
      >
        {/* All slides share one grid cell, so the banner takes the height of the tallest image */}
        <div className="grid">
          {slides.map((slide, i) => (
            <button
              key={slide.id}
              type="button"
              onClick={() => slide.product && setActiveModalProduct(slide.product)}
              tabIndex={i === active ? 0 : -1}
              aria-hidden={i !== active}
              aria-label={slide.product ? `Відкрити товар: ${slide.product.title}` : `Банер ${i + 1}`}
              className={`[grid-area:1/1] transition-opacity duration-700 ${
                i === active ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
              } ${slide.product ? 'cursor-pointer' : 'cursor-default'}`}
            >
              <img
                src={slide.image}
                alt={slide.product ? slide.product.title : ''}
                className="w-full h-auto block"
                loading={i === 0 ? 'eager' : 'lazy'}
              />
            </button>
          ))}
        </div>

        {count > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(active - 1)}
              aria-label="Попередній банер"
              className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-white/80 hover:bg-white text-slate-700 shadow flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => go(active + 1)}
              aria-label="Наступний банер"
              className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-white/80 hover:bg-white text-slate-700 shadow flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
            >
              <ChevronRight className="w-5 h-5" />
            </button>

            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex gap-1.5">
              {slides.map((slide, i) => (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => go(i)}
                  aria-label={`Банер ${i + 1}`}
                  className={`h-2 rounded-full transition-all ${
                    i === active ? 'w-6 bg-white' : 'w-2 bg-white/60 hover:bg-white/90'
                  }`}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
