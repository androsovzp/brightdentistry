import { useState } from 'react';
import { bucketLabel, formatInt, labelEvery, niceScale } from '../lib/stats.js';

// Стовпчики за днями або тижнями: один ряд, один колір (chart-1). Наведення або стрілки на клавіатурі — підказка з точним числом.
export function ColumnChart({ rows, field, label, bucket }) {
  const [active, setActive] = useState(null);
  const values = rows.map((r) => r[field] || 0);
  const { top, ticks } = niceScale(Math.max(...values, 0));
  const show = labelEvery(rows.length);
  const pick = active === null ? null : rows[active];
  const move = (e) => {
    const last = rows.length - 1;
    const at = active ?? last;
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(Math.min(last, Math.max(0, next)));
  };
  return (
    <div className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
      <div className="relative h-52 w-8" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} className="absolute right-0 -translate-y-1/2 text-micro font-medium text-ink-muted tabular-nums" style={{ bottom: `${(t / top) * 100}%` }}>{formatInt(t)}</span>
        ))}
      </div>
      <div
        className="relative h-52 rounded-field outline-none"
        role="group" tabIndex={0}
        aria-label={`${label}. Стрілки ліворуч і праворуч — по ${bucket === 'week' ? 'тижнях' : 'днях'}`}
        onKeyDown={move} onFocus={() => setActive((a) => a ?? rows.length - 1)} onBlur={() => setActive(null)} onMouseLeave={() => setActive(null)}
      >
        {ticks.map((t) => (
          <div key={t} className="pointer-events-none absolute inset-x-0 border-t border-ink-line" style={{ bottom: `${(t / top) * 100}%` }} aria-hidden="true" />
        ))}
        <div className="absolute inset-0 flex items-end gap-0.5">
          {rows.map((r, i) => (
            <div
              key={r.d}
              className={`flex h-full min-w-0 flex-1 items-end justify-center rounded-t ${active === i ? 'bg-surface-hover' : ''}`}
              onMouseEnter={() => setActive(i)}
            >
              {values[i] > 0 && <div className="w-full max-w-6 rounded-t bg-chart-1" style={{ height: `${(values[i] / top) * 100}%` }} />}
            </div>
          ))}
        </div>
        {pick && (
          <div
            className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-field bg-ink px-2.5 py-1.5 text-micro text-white shadow-raised"
            style={{ left: `${((active + 0.5) / rows.length) * 100}%`, transform: `translateX(${active < rows.length / 6 ? '-15%' : active > (rows.length * 5) / 6 ? '-85%' : '-50%'})` }}
          >
            <span className="block font-medium">{bucketLabel(pick.d, bucket)}</span>
            {label}: <span className="text-small font-extrabold tabular-nums">{formatInt(values[active])}</span>
          </div>
        )}
        <p className="sr-only" aria-live="polite">{pick ? `${bucketLabel(pick.d, bucket)}: ${values[active]}` : ''}</p>
      </div>
      <div />
      <div className="mt-1 flex gap-0.5" aria-hidden="true">
        {rows.map((r, i) => (
          <span key={r.d} className={`min-w-0 flex-1 overflow-visible whitespace-nowrap text-micro font-medium text-ink-muted ${i === 0 ? "text-left" : i === rows.length - 1 ? "flex justify-end" : "flex justify-center"}`}>
            {show(i) ? bucketLabel(r.d, 'day') : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

// Рейтинг: підпис, смуга (довжина — частка від найбільшого), число. Підписи й числа — текстом, не кольором.
export function RankBars({ rows, empty = 'Даних немає', format = formatInt, note }) {
  if (!rows.length || rows.every((r) => !r.n)) return <p className="text-small text-ink-muted">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.n), 1);
  return (
    <ul className="grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1.5">
      {rows.map((r) => (
        <li key={r.label} className="contents text-row">
          <span className="truncate" title={r.label}>{r.label}</span>
          <span className="h-3 rounded-r bg-surface-app" aria-hidden="true">
            {r.n > 0 && <span className="block h-3 rounded-r bg-chart-1" style={{ width: `${Math.max(2, (r.n / max) * 100)}%` }} />}
          </span>
          <span className="num text-right font-bold">{format(r.n)}{note && <span className="ml-1.5 font-medium text-ink-muted">{note(r)}</span>}</span>
        </li>
      ))}
    </ul>
  );
}
