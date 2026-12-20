import { useId, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Search, X } from 'lucide-react';
import { useCart } from '@/lib/store';
import { useCatalog } from '@/lib/useCatalog';
import { INSTAGRAM } from '@/lib/site';
import { countProducts } from '@/lib/format';
import Price from './ui/Price';
import ProductImage from './ui/ProductImage';

const POPULAR = ['Curaprox', 'BioRepair', 'Vitis', 'флос', 'ксиліт', 'електрична'];
const MAX_SUGGESTIONS = 6;

function Highlight({ text, query }) {
  const start = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (start < 0) return text;
  const end = start + query.length;
  return (
    <>
      {text.slice(0, start)}
      <mark className="rounded-sm bg-pink-100 text-pink-800">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

// Пошук із підказками. inline — поле в шапці зі списком під ним; інакше — вміст повноекранного вікна.
export default function SearchBox({ inline = false, onDone }) {
  const router = useRouter();
  const listId = useId();
  const { setActiveModalProduct } = useCart();
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(!inline);
  const [active, setActive] = useState(-1);
  const catalog = useCatalog(isOpen);

  const term = query.trim();
  const found = term && catalog ? catalog.searchProducts(term) : [];
  const suggestions = found.slice(0, MAX_SUGGESTIONS);

  const finish = () => {
    if (inline) setIsOpen(false);
    onDone?.();
  };
  const openProduct = (product) => {
    finish();
    setActiveModalProduct(product);
  };
  const change = (value) => {
    setQuery(value);
    setActive(-1);
    setIsOpen(true);
  };

  const submit = (e) => {
    e.preventDefault();
    if (suggestions[active]) {
      openProduct(suggestions[active]);
    } else if (term) {
      finish();
      router.push({ pathname: '/catalog', query: { search: term } });
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape' && inline) setIsOpen(false);
    const last = suggestions.length - 1;
    if (last < 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i >= last ? 0 : i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i <= 0 ? last : i - 1));
    }
  };

  return (
    <div
      className="relative w-full"
      onBlur={(e) => inline && !e.currentTarget.contains(e.relatedTarget) && setIsOpen(false)}
    >
      <form role="search" onSubmit={submit} className="relative">
        <Search size={20} aria-hidden="true" className="pointer-events-none absolute left-4 top-3.5 text-ink-muted" />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoFocus={!inline}
          role="combobox"
          aria-label="Пошук товарів"
          aria-expanded={isOpen && suggestions.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          placeholder="Назва, бренд або код"
          value={query}
          onChange={(e) => change(e.target.value)}
          // Не onFocus: після закриття товару фокус повертається сюди, і список відкривався б знову
          onClick={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          className="field rounded-full px-11"
        />
        {query && (
          <button
            type="button"
            onClick={() => change('')}
            aria-label="Очистити пошук"
            className="absolute right-0.5 top-0.5 flex h-tap w-tap items-center justify-center rounded-full text-ink-muted hover:text-pink-700"
          >
            <X size={20} />
          </button>
        )}
      </form>

      {isOpen && (
        <div
          // Клік по списку не забирає фокус із поля, інакше список закрився б раніше за клік
          onMouseDown={(e) => inline && e.preventDefault()}
          className={
            inline
              ? 'absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-card bg-white shadow-overlay'
              : '-mx-4 mt-2'
          }
        >
          {!term && (
            <div className="space-y-3 p-4">
              <p className="text-small font-bold text-ink-muted">Часто шукають</p>
              <div className="flex flex-wrap gap-2">
                {POPULAR.map((word) => (
                  <button key={word} type="button" className="chip" onClick={() => change(word)}>
                    {word}
                  </button>
                ))}
              </div>
            </div>
          )}

          <ul id={listId} role="listbox" aria-label="Знайдені товари">
            {suggestions.map((product, i) => (
              <li
                key={product.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onClick={() => openProduct(product)}
                className={`flex cursor-pointer items-center gap-3 px-4 py-2 hover:bg-pink-50 ${i === active ? 'bg-pink-50' : ''}`}
              >
                <span className="flex h-tap w-tap shrink-0 items-center justify-center">
                  <ProductImage src={product.image} compact />
                </span>
                <span className="line-clamp-2 min-w-0 flex-1 text-card-title">
                  <Highlight text={product.title} query={term} />
                </span>
                <Price product={product} size="sm" className="shrink-0 flex-col items-end" />
              </li>
            ))}
          </ul>

          {found.length > MAX_SUGGESTIONS && (
            <Link
              href={{ pathname: '/catalog', query: { search: term } }}
              onClick={finish}
              className="flex min-h-12 items-center justify-center border-t border-ink-line font-bold text-pink-600 hover:bg-pink-50"
            >
              Показати {countProducts(found.length)}
            </Link>
          )}

          {term && catalog && found.length === 0 && (
            <div className="space-y-3 p-4" role="status">
              <p>За запитом «{term}» нічого не знайшли. Напишіть нам — підкажемо, що є.</p>
              <a href={INSTAGRAM.href} target="_blank" rel="noopener noreferrer" className="btn-secondary btn-sm">
                Написати нам
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
