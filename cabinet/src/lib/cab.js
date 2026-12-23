import { createContext, useCallback, useContext, useState } from 'react';

// Спільне для екранів: { api, data, now, card, setCard, reload, offline, times }
export const Cab = createContext(null);
export const useCab = () => useContext(Cab);

// Що людина бачила востаннє: { час, лікар }. Якщо клініка змінила візит, поки кабінет відкрито, кажемо про це прямо.
export function useTimes() {
  const [seen, setSeen] = useState({});
  const accept = useCallback((visits) => setSeen((all) => ({
    ...all, ...Object.fromEntries(visits.map((v) => [v.id, { start: v.start, doctor: v.doctor }])) })), []);
  return { seen, accept };
}
