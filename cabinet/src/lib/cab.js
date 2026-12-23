import { createContext, useCallback, useContext, useRef, useState } from 'react';

// Спільне для екранів: { api, data, now, card, setCard, reload, offline, times }
export const Cab = createContext(null);
export const useCab = () => useContext(Cab);

// Ключ запиту: повтор того самого після обриву зв'язку сервер не прийме вдруге, а виправлений — прийме
export function useRequestKey() {
  const last = useRef({});
  return useCallback((payload) => {
    const json = JSON.stringify(payload);
    if (last.current.json !== json) last.current = { json, key: crypto.randomUUID() };
    return last.current.key;
  }, []);
}

// Що людина бачила востаннє: { час, лікар }. Якщо клініка змінила візит, поки кабінет відкрито, кажемо про це прямо.
export function useTimes() {
  const [seen, setSeen] = useState({});
  const accept = useCallback((visits) => setSeen((all) => ({
    ...all, ...Object.fromEntries(visits.map((v) => [v.id, { start: v.start, doctor: v.doctor }])) })), []);
  return { seen, accept };
}
