import { useEffect, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';

// Фото товару; якщо його немає або файл не завантажився — «Фото скоро».
// compact — мініатюри, де підпис не вміщається.
export default function ProductImage({ src, alt = '', compact = false, eager = false }) {
  const ref = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Помилка могла статися ще до того, як React підключив onError
    const img = ref.current;
    setFailed(Boolean(img?.complete && img.naturalWidth === 0));
  }, [src]);

  if (!src || failed) {
    return (
      <span className="flex h-full w-full flex-col items-center justify-center gap-1 rounded-field bg-pink-50 text-pink-300">
        <ImageOff size={compact ? 20 : 32} aria-hidden="true" />
        {!compact && <span className="text-micro text-ink-muted">Фото скоро</span>}
      </span>
    );
  }
  return (
    <img
      ref={ref}
      src={src}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={() => setFailed(true)}
      className="max-h-full max-w-full object-contain"
    />
  );
}
