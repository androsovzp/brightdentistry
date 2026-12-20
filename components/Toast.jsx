import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { AlertCircle, Check, Info, X } from 'lucide-react';
import { useCart } from '@/lib/store';
import { PHONE } from '@/lib/site';

const HIDE_AFTER_MS = 4000;
const LOOK = {
  added: 'bg-ink text-white',
  info: 'border border-ink-line bg-white text-ink',
  error: 'bg-danger-soft text-ink',
};

export default function Toast() {
  const { pathname } = useRouter();
  const { toast, setToast } = useCart();
  const isError = toast?.type === 'error';

  useEffect(() => {
    if (!toast || isError) return undefined; // помилку закриває людина
    const timer = setTimeout(() => setToast(null), HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [toast, isError, setToast]);

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-center md:bottom-auto md:left-auto md:right-6 md:top-header-full md:pt-4 print:hidden"
    >
      {toast && (
        <div className={`pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-thumb p-3 shadow-overlay ${LOOK[toast.type]}`}>
          {toast.type === 'added' && (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-success">
              <Check size={20} aria-hidden="true" />
            </span>
          )}
          {toast.type === 'info' && <Info size={24} aria-hidden="true" className="shrink-0 text-pink-600" />}
          {isError && <AlertCircle size={24} aria-hidden="true" className="shrink-0 text-danger" />}
          <p className="min-w-0 flex-1 text-sm font-bold">
            {toast.message}
            {isError && <a href={PHONE.href} className="mt-1 block underline underline-offset-4">{PHONE.label}</a>}
          </p>
          {toast.type === 'added' && pathname !== '/checkout' ? (
            <Link href="/checkout" onClick={() => setToast(null)} className="btn-on-pink btn-sm">
              Оформити
            </Link>
          ) : (
            <button type="button" onClick={() => setToast(null)} aria-label="Закрити сповіщення" className="-m-1 flex h-tap w-tap shrink-0 items-center justify-center rounded-full">
              <X size={20} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
