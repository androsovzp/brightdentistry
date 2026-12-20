import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';

// items: [{ label, href }], остання ланка — поточна сторінка, без href.
export default function Breadcrumbs({ items }) {
  const parent = items[items.length - 2];
  return (
    <nav aria-label="Навігаційний ланцюжок" className="text-small font-bold text-ink-muted print:hidden">
      <Link href={parent.href} className="-ml-1 inline-flex min-h-tap items-center gap-1 hover:text-pink-700 md:hidden">
        <ChevronLeft size={20} aria-hidden="true" />
        {parent.label}
      </Link>
      <ol className="hidden min-h-tap items-center gap-1 md:flex">
        {items.map(({ label, href }) => (
          <li key={label} className={`flex items-center gap-1 ${href ? 'shrink-0' : 'min-w-0'}`}>
            {href ? (
              <>
                <Link href={href} className="flex min-h-tap items-center hover:text-pink-700">{label}</Link>
                <ChevronRight size={20} aria-hidden="true" />
              </>
            ) : (
              <span aria-current="page" className="truncate text-ink">{label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
