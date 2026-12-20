import { AlertCircle } from 'lucide-react';

// Поле форми: підпис, підказка й помилка зв'язані з полем для читалок з екрана.
export default function Field({
  id,
  label,
  hint,
  error,
  prefix,
  optional = false,
  as: Control = 'input',
  className = '',
  ...props
}) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  const control = (
    <Control
      id={id}
      name={id}
      className={`field ${Control === 'textarea' ? 'h-auto py-3' : ''} ${prefix ? 'rounded-l-none' : ''}`}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy}
      aria-required={!optional}
      {...props}
    />
  );
  return (
    <div className={className}>
      <label htmlFor={id} className="field-label">
        {label}
        {optional && <span className="font-medium text-ink-muted"> (необов’язково)</span>}
      </label>
      {prefix ? (
        <div className="flex">
          <span className="flex h-12 items-center rounded-l-field border border-r-0 border-ink-field bg-stock-soft px-3.5 font-bold text-ink-soft">
            {prefix}
          </span>
          {control}
        </div>
      ) : (
        control
      )}
      {hint && <p id={`${id}-hint`} className="field-hint">{hint}</p>}
      {error && (
        <p id={`${id}-error`} className="field-error">
          <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}
    </div>
  );
}
