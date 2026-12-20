import { useEffect, useState } from 'react';

let loading;

// Завантажує каталог, лише коли він справді потрібен (відкрили пошук чи порожній кошик). null — ще вантажиться.
export function useCatalog(enabled) {
  const [catalog, setCatalog] = useState(null);

  useEffect(() => {
    if (!enabled || catalog) return undefined;
    let active = true;
    loading = loading || import('@/lib/data');
    loading.then(
      (module) => active && setCatalog(module),
      () => {
        loading = undefined;
      }
    );
    return () => {
      active = false;
    };
  }, [enabled, catalog]);

  return catalog;
}
