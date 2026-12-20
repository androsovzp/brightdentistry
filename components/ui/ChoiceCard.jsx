import { Info } from 'lucide-react';

// Радіо-картка. unavailable — пояснення, чому варіант зараз недоступний.
export default function ChoiceCard({ name, value, checked, onChange, title, hint, unavailable }) {
  let look = 'cursor-pointer border-ink-line bg-white hover:border-pink-300';
  if (checked) look = 'cursor-pointer border-pink-600 bg-pink-50';
  if (unavailable) look = 'cursor-not-allowed border-dashed border-ink-field bg-stock-soft';

  return (
    <label className={`flex gap-3 rounded-card border-2 p-4 ${look}`}>
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={Boolean(unavailable)}
        onChange={() => onChange(value)}
        className="mt-0.5 h-5 w-5 shrink-0 rounded-full accent-pink-600"
      />
      <span className="space-y-1">
        <span className="block text-body-strong">{title}</span>
        {hint && <span className="block text-small text-ink-soft">{hint}</span>}
        {unavailable && (
          <span className="flex items-start gap-1.5 text-small font-bold text-warning">
            <Info size={16} className="mt-px shrink-0" aria-hidden="true" />
            {unavailable}
          </span>
        )}
      </span>
    </label>
  );
}
