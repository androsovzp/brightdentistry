import { Minus, Plus } from 'lucide-react';
import { MAX_QUANTITY } from '@/lib/store';

const BUTTON =
  'flex h-tap w-tap items-center justify-center rounded-full text-ink hover:bg-pink-50 hover:text-pink-700 disabled:cursor-not-allowed disabled:bg-transparent disabled:text-ink-line';

export default function QuantityStepper({ value, onChange, label }) {
  return (
    <div role="group" aria-label={`Кількість: ${label}`} className="inline-flex items-center rounded-full border border-ink-line bg-white">
      <button type="button" className={BUTTON} aria-label="Зменшити кількість" disabled={value <= 1} onClick={() => onChange(value - 1)}>
        <Minus size={20} />
      </button>
      <span className="min-w-8 text-center font-extrabold tabular-nums" aria-live="polite">
        {value}
      </span>
      <button type="button" className={BUTTON} aria-label="Збільшити кількість" disabled={value >= MAX_QUANTITY} onClick={() => onChange(value + 1)}>
        <Plus size={20} />
      </button>
    </div>
  );
}
