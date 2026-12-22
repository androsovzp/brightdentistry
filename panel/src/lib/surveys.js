// «Анкети»: оцінки після візиту й загальні відгуки. Формули ті самі, що в боті (backend/app/services/surveys.py).
import { PERIODS, periodOf } from './sources.js';

export { PERIODS };
export const PAGE_SIZE = 20; // як на сервері (services/panel_surveys.py)
export const LOW_CSAT = 3; // 1–3 з 5 — незадоволений
export const LOW_NPS = 6; // 0–6 з 10 — критик

export const ONLY = [['', 'Усі'], ['low', 'Низькі оцінки'], ['comments', 'З коментарем']];

// Адреса: #/surveys — 30 днів, #/surveys/90, #/surveys/all, #/surveys/feedback — загальні відгуки
export function viewOf(route) {
  if (route[1] === 'feedback') return { tab: 'feedback', period: periodOf(undefined) };
  return { tab: 'surveys', period: periodOf(route[1]) };
}

const round1 = (v) => Math.round(v * 10) / 10;

// CSAT — частка оцінок 4–5 у відсотках
export const csatPct = (values) => (values.length ? round1((100 * values.filter((v) => v >= 4).length) / values.length) : null);

// NPS — частка 9–10 мінус частка 0–6, від −100 до +100
export function npsScore(values) {
  if (!values.length) return null;
  const promoters = values.filter((v) => v >= 9).length;
  const detractors = values.filter((v) => v <= LOW_NPS).length;
  return round1((100 * (promoters - detractors)) / values.length);
}

export const isLow = (s) => (s.csat !== null && s.csat <= LOW_CSAT) || (s.nps !== null && s.nps <= LOW_NPS);

// Зведення як на сервері: кількість, CSAT, середня оцінка, NPS
export function summarize(rows) {
  const cs = rows.map((r) => r.csat).filter((v) => v !== null);
  const ns = rows.map((r) => r.nps).filter((v) => v !== null);
  return {
    n: rows.length, csat: csatPct(cs), csatAvg: cs.length ? Math.round((100 * cs.reduce((a, v) => a + v, 0)) / cs.length) / 100 : null, nps: npsScore(ns),
  };
}

// Колір оцінки: червоний — низька, зелений — висока, решта — нейтральна. Колір лише підсилює: число й підпис видно завжди
export function scoreTone(kind, v) {
  if (v === null || v === undefined) return 'none';
  if (kind === 'csat') return v <= LOW_CSAT ? 'low' : 'high';
  return v <= LOW_NPS ? 'low' : v >= 9 ? 'high' : 'mid';
}

export const NPS_GROUP = { low: 'критик', mid: 'нейтральний', high: 'промоутер' };

export const pageCount = (total) => Math.max(1, Math.ceil(total / PAGE_SIZE));
