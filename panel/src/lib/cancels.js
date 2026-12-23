// Вкладка «Скасування» екрана «Дзвінки»: чисті функції над GET /api/panel/calls/cancelled. Перевіряються в tests/cancels.test.mjs.

// Коди й підписи — як на сервері (backend/app/services/cancels.py)
export const REASONS = [
  ['illness', 'Хвороба'],
  ['plans', 'Змінилися плани'],
  ['time', 'Незручний час'],
  ['price', 'Вартість'],
  ['other_clinic', 'Обрав іншу клініку'],
  ['clinic', 'Скасувала клініка'],
  ['no_contact', "Не вдалося зв'язатися"],
  ['other', 'Інше'],
];
export const REASON_LABEL = Object.fromEntries(REASONS);

// Перенесений візит лишається в клініці, тож частина причин до нього не підходить
const FOR_MOVED = ['illness', 'plans', 'time', 'clinic', 'other'];
const MOVED_LABEL = { clinic: 'Перенесла клініка' };

// Кнопки рядка: [код, підпис]. Уже вказана причина видна завжди, навіть якщо для цього виду її не пропонуємо
export const reasonsFor = (row) => (row.kind === 'cancelled' ? REASONS : REASONS
  .filter(([key]) => FOR_MOVED.includes(key) || row.mark?.reason === key)
  .map(([key, label]) => [key, MOVED_LABEL[key] || label]));

export const PERIODS = [[7, '7 днів'], [30, '30 днів']];

// filters: { kind, only, doctor }. kept — рядки, яким причину вказали щойно: не зникають з-під руки, доки фільтр не змінили
export function filterRows(rows, { kind = 'cancelled', only = true, doctor = '' } = {}, kept = new Set()) {
  return rows.filter((r) => r.kind === kind && (!doctor || r.doctor === doctor) && (!only || !r.mark || kept.has(r.visit)));
}

export function summary(rows) {
  const count = (kind) => {
    const all = rows.filter((r) => r.kind === kind);
    return { total: all.length, left: all.filter((r) => !r.mark).length };
  };
  return { cancelled: count('cancelled'), moved: count('moved') };
}
