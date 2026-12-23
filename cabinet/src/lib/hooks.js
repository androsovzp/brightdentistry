import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

export function useNow(every = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

// Адреса після #: /visits/123/move. Лише номери, без імен.
const readHash = () => window.location.hash.replace(/^#\/?/, '');
const onHash = (cb) => { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb); };
export const useRoute = () => useSyncExternalStore(onHash, readHash).split('/').filter(Boolean);
export const go = (path) => { window.location.hash = `/${path}`; };

// Дані із сервера, що оновлюються самі, поки сторінка відкрита. every: 0 — без опитування.
// Одна невдача буває й від перезапуску сервера, тому offline — лише після другої поспіль.
export function useLive(load, every = 0) {
  const [state, setState] = useState({ data: null, error: null, offline: false });
  const seq = useRef({ started: 0, applied: 0, failures: 0 });
  const reload = useCallback(async () => {
    const s = seq.current;
    s.started += 1;
    const mine = s.started;
    try {
      const data = await load();
      if (mine < s.applied) return;
      s.applied = mine;
      s.failures = 0;
      setState((prev) => (prev.data === data && !prev.offline && !prev.error ? prev : { data, error: null, offline: false }));
    } catch (error) {
      if (mine < s.applied) return;
      s.failures += 1;
      setState((prev) => (prev.data ? { ...prev, offline: s.failures > 1 } : { data: null, error, offline: false }));
    }
  }, [load]);
  useEffect(() => {
    seq.current = { started: seq.current.started, applied: seq.current.started, failures: 0 };
    setState({ data: null, error: null, offline: false });
    reload();
    if (!every) return undefined;
    const tick = () => { if (document.visibilityState === 'visible') reload(); };
    const timer = setInterval(tick, every);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('online', tick);
    };
  }, [reload, every]);
  return { ...state, reload };
}

// Дія за кнопкою: { busy, error, run }. Поки триває, удруге не запускається.
export function useAction(action) {
  const [state, setState] = useState({ busy: false, error: null });
  const ref = useRef(action);
  const busy = useRef(false);
  useEffect(() => { ref.current = action; });
  const run = useCallback(async (...args) => {
    if (busy.current) return;
    busy.current = true;
    setState({ busy: true, error: null });
    let error = null;
    try { await ref.current(...args); } catch (e) { error = e; }
    busy.current = false;
    setState({ busy: false, error });
  }, []);
  const clear = useCallback(() => setState((s) => (s.error ? { ...s, error: null } : s)), []);
  return { ...state, run, clear };
}

// Екранну клавіатуру відкрито: видима частина помітно нижча за вікно
export function useKeyboard() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return undefined;
    let full = window.innerHeight;
    const check = () => {
      full = Math.max(full, window.innerHeight);
      const typing = /^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName);
      setOpen(typing && v.scale < 1.1 && full - v.height > 150);
    };
    const turned = () => { full = window.innerHeight; };
    v.addEventListener('resize', check);
    window.addEventListener('orientationchange', turned);
    document.addEventListener('focusout', check);
    return () => {
      v.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', turned);
      document.removeEventListener('focusout', check);
    };
  }, []);
  return open;
}

export function useMediaUrl(load) {
  const [state, setState] = useState({});
  useEffect(() => {
    if (!load) return undefined;
    let url;
    let gone = false;
    load().then((blob) => {
      if (gone) return;
      url = URL.createObjectURL(blob);
      setState({ url });
    }, () => { if (!gone) setState({ error: true }); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [load]);
  return state;
}
