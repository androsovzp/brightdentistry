import { DAYS, PARTS } from '../lib/visits.js';
import { Radios, Toggle } from './ui.jsx';

// Зручні дні й частина дня. «Будь-коли» — нічого не вибрано
export function When({ days, part, onChange }) {
  const toggle = (d) => onChange({ part, days: days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort() });
  return (
    <div className="grid gap-3">
      <h2 className="text-h3">Зручні дні</h2>
      <div className="pick-grid" role="group" aria-label="Зручні дні">
        {DAYS.map(([short, full], i) => <Toggle key={short} on={days.includes(i)} label={full} onChange={() => toggle(i)}>{short}</Toggle>)}
      </div>
      <h2 className="text-h3">Частина дня</h2>
      <Radios label="Частина дня" optional value={part} onChange={(p) => onChange({ days, part: p })} options={PARTS.map(([value, label, hint]) => ({ value, label, hint }))} />
      <Toggle on={!days.length && !part} onChange={() => onChange({ days: [], part: null })}>Будь-коли</Toggle>
    </div>
  );
}
