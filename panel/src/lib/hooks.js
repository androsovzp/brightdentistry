import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

export function useMedia(query) {
  return useSyncExternalStore(
    useCallback((cb) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    }, [query]),
    () => window.matchMedia(query).matches,
  );
}

// Поточний час, що оновлюється сам: «чекає 25 хв» не застигає.
export function useNow(every = 20_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

// Адреса після #: /dialogs/72/card. У ній лише номери, без імен пацієнтів.
const readHash = () => window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
export function useRoute() {
  const [route, setRoute] = useState(readHash);
  useEffect(() => {
    const onChange = () => setRoute(readHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const navigate = useCallback((path, { replace = false } = {}) => {
    if (replace) {
      window.history.replaceState(null, '', `#/${path}`);
      setRoute(readHash());
    } else {
      window.location.hash = `/${path}`;
    }
  }, []);
  return [route, navigate];
}

export function useStored(key, initial) {
  const [value, setValue] = useState(() => {
    try { return localStorage.getItem(key) ?? initial; } catch { return initial; }
  });
  const save = (next) => {
    setValue(next);
    try { localStorage.setItem(key, next); } catch { /* приватний режим: працюємо без збереження */ }
  };
  return [value, save];
}

// Незавершені відповіді. Лежать у sessionStorage: переживають оновлення сторінки, але зникають із закриттям вкладки,
// щоб тексти для пацієнтів не лишалися на спільному комп'ютері.
// Окремо для кожного працівника: після сеансу іншої людини її тексти не покажемо.
export function useDrafts(meId) {
  const key = `panel.drafts.${meId}`;
  const [drafts, setDrafts] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(key)) || {}; } catch { return {}; }
  });
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(drafts)); } catch { /* без збереження */ }
  }, [key, drafts]);
  const setDraft = useCallback((id, text) => setDrafts((all) => {
    if (!text) {
      const { [id]: _, ...rest } = all;
      return rest;
    }
    return { ...all, [id]: { text, startedAt: all[id]?.startedAt || Date.now() } };
  }), []);
  // Під час виходу панель уже може бути закрита, тож стираємо й саме сховище
  const clearDrafts = useCallback(() => {
    setDrafts({});
    try { sessionStorage.removeItem(key); } catch { /* без збереження */ }
  }, [key]);
  return [drafts, setDraft, clearDrafts];
}

export const UNDO_MS = 5000;

// Відповіді, які ще можна скасувати. Таймер живе в застосунку, а не в полі вводу:
// перехід до іншої розмови не зупиняє надсилання.
export function useOutbox(send) {
  const [pending, setPending] = useState({});
  const [errors, setErrors] = useState({});
  const timers = useRef(new Map());
  const sendRef = useRef(send);
  useEffect(() => { sendRef.current = send; });

  // Панель закрилася (сеанс завершився): не надсилаємо, текст лишається в чернетці
  useEffect(() => {
    const all = timers.current;
    return () => { all.forEach(clearTimeout); all.clear(); };
  }, []);

  const drop = (id) => setPending(({ [id]: _, ...rest }) => rest);
  const setError = useCallback((id, text) => setErrors(({ [id]: _, ...rest }) => (text ? { ...rest, [id]: text } : rest)), []);

  const enqueue = useCallback((id, text, lastIn) => {
    if (timers.current.has(id)) return;
    setError(id, null);
    setPending((all) => ({ ...all, [id]: { text, deadline: Date.now() + UNDO_MS } }));
    timers.current.set(id, setTimeout(async () => {
      timers.current.delete(id);
      drop(id);
      try {
        await sendRef.current(id, text, lastIn);
      } catch (e) {
        setError(id, e.message);
      }
    }, UNDO_MS));
  }, [setError]);

  const cancel = useCallback((id) => {
    if (!timers.current.has(id)) return;
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    drop(id);
  }, []);

  // Закриття вкладки в ці 5 секунд загубило б відповідь — браузер перепитає.
  const busy = Object.keys(pending).length > 0;
  useEffect(() => {
    if (!busy) return undefined;
    const ask = (e) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [busy]);

  return { pending, errors, setError, enqueue, cancel };
}
