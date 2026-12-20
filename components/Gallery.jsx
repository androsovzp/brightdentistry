import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import ProductImage from './ui/ProductImage';

// Фото товару: велике, стрілки й мініатюри (якщо фото кілька)
export default function Gallery({ images, title }) {
  const [index, setIndex] = useState(0);
  const many = images.length > 1;
  const go = (step) => setIndex((i) => (i + step + images.length) % images.length);

  const handleKeyDown = (e) => {
    if (!many) return;
    if (e.key === 'ArrowLeft') go(-1);
    if (e.key === 'ArrowRight') go(1);
  };

  return (
    <div className="min-w-0 space-y-3" onKeyDown={handleKeyDown}>
      <div className="relative flex aspect-product items-center justify-center rounded-tile bg-white p-8 shadow-card">
        <ProductImage key={images[index]} src={images[index]} alt={title} eager />
        {many && (
          <div className="absolute inset-x-3 flex justify-between">
            <button type="button" onClick={() => go(-1)} aria-label="Попереднє фото" className="btn-icon">
              <ChevronLeft size={24} />
            </button>
            <button type="button" onClick={() => go(1)} aria-label="Наступне фото" className="btn-icon">
              <ChevronRight size={24} />
            </button>
          </div>
        )}
      </div>
      {many && (
        <ul className="no-scrollbar flex gap-2 overflow-x-auto p-1">
          {images.map((src, i) => (
            <li key={src} className="shrink-0">
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Фото ${i + 1} з ${images.length}`}
                aria-pressed={i === index}
                className="flex h-16 w-16 items-center justify-center rounded-thumb border-2 border-ink-line bg-white p-1 aria-pressed:border-pink-600"
              >
                <ProductImage src={src} compact />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
