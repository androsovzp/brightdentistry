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

// Файли, вибрані для відповіді. Лише в пам'яті: на спільному комп'ютері від них нічого не лишається.
export function useFiles() {
  const [files, setAll] = useState({});
  const setFiles = useCallback((id, next) => setAll((all) => {
    const list = typeof next === 'function' ? next(all[id] || []) : next;
    const { [id]: _, ...rest } = all;
    return list.length ? { ...rest, [id]: list } : rest;
  }), []);
  return [files, setFiles];
}

// Адреса вмісту вкладення для <img>, <audio>, <video>. Живе, доки вкладення на екрані.
export function useMediaUrl(load) {
  const [state, setState] = useState({});
  useEffect(() => {
    if (!load) return undefined;
    let url;
    let gone = false;
    setState({ loading: true });
    load().then((blob) => {
      if (gone) return;
      url = URL.createObjectURL(blob);
      setState({ url });
    }, (e) => { if (!gone) setState({ error: e.message }); });
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [load]);
  return state;
}

export const UNDO_MS = 5000;

// Відповіді, які ще можна скасувати. Таймер живе в застосунку, а не в полі вводу:
// перехід до іншої розмови не зупиняє надсилання.
export function useOutbox(send) {
  const [pending, setPending] = useState({});
  const [errors, setErrors] = useState({});
  const timers = useRef(new Map()); // ще можна скасувати
  const sending = useRef(new Set()); // уже надсилається: файли їдуть кілька секунд
  const sendRef = useRef(send);
  useEffect(() => { sendRef.current = send; });

  // Панель закрилася (сеанс завершився): не надсилаємо, текст лишається в чернетці
  useEffect(() => {
    const all = timers.current;
    return () => { all.forEach(clearTimeout); all.clear(); };
  }, []);

  const drop = (id) => setPending(({ [id]: _, ...rest }) => rest);
  const setError = useCallback((id, text) => setErrors(({ [id]: _, ...rest }) => (text ? { ...rest, [id]: text } : rest)), []);

  const enqueue = useCallback((id, text, lastIn, files = []) => {
    if (timers.current.has(id) || sending.current.has(id)) return;
    setError(id, null);
    setPending((all) => ({ ...all, [id]: { text, files, deadline: Date.now() + UNDO_MS } }));
    timers.current.set(id, setTimeout(async () => {
      timers.current.delete(id);
      sending.current.add(id);
      setPending((all) => ({ ...all, [id]: { ...all[id], sending: true } }));
      try {
        await sendRef.current(id, text, lastIn, files);
      } catch (e) {
        setError(id, e.message);
      }
      sending.current.delete(id);
      drop(id);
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

// Завантаження з повтором: попередні дані лишаються на екрані, поки йде новий запит
export function useLoad(load) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const latest = useRef(0);
  const run = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await load();
      if (mine === latest.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (mine === latest.current) setState((s) => ({ ...s, error, loading: false }));
    }
  }, [load]);
  useEffect(() => { run(); }, [run]);
  return [state, run];
}
