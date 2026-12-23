import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, BellOff, CalendarCheck, CalendarClock, CalendarX, Check, CheckCircle2, CircleSlash, Clock, Copy, Hourglass,
  Loader2, MessageCircleOff, MessageSquareText, Phone, PhoneCall, PhoneMissed,
} from 'lucide-react';
import { Badge } from '../components/ui.jsx';
import { formatPhone, REASONS, RESULTS, telHref } from '../lib/calls.js';
import { shortName } from '../lib/dialogs.js';
import { formatTime } from '../lib/time.js';

const REASON_ICON = {
  cancel: CalendarX, reschedule: CalendarClock, call_me: PhoneCall, undelivered: MessageCircleOff,
  no_response: Clock, waiting: Hourglass, not_connected: CircleSlash, no_reminder: BellOff,
};
const RESULT_ICON = { ok: Check, miss: PhoneMissed, move: CalendarClock, cancel: CalendarX };

export function ReasonBadge({ row }) {
  if (row.kind === 'confirmed') {
    return <Badge def={['status-success', CheckCircle2, 'Підтверджено', row.confirmedBy === 'bot' ? 'Бот:' : 'ClinicCards:']} />;
  }
  if (!row.reason) return null;
  const [label, tone] = REASONS[row.reason];
  return <Badge def={[`status-${tone}`, REASON_ICON[row.reason], label]} />;
}

export function CcStatus({ row }) {
  const ok = row.status === 'CONFIRMED';
  const Icon = ok ? CalendarCheck : CalendarClock;
  return (
    <span className={`inline-flex items-center gap-1 text-micro ${ok ? 'text-status-success' : 'text-ink-muted'}`}>
      <Icon size={14} aria-hidden="true" className="shrink-0" />ClinicCards: {row.statusLabel}
    </span>
  );
}

// На телефоні номер набирається, на комп'ютері — копіюється. І те, й інше показує колегам «дзвонить»
export function PhoneButton({ raw, narrow, onUse }) {
  if (!raw) {
    return <span className="inline-flex items-center gap-1 text-small font-bold text-status-attention"><AlertTriangle size={14} aria-hidden="true" />Без телефону</span>;
  }
  const phone = formatPhone(raw);
  if (narrow) {
    return <a href={telHref(raw)} className="btn-secondary btn-xs justify-start tabular-nums" onClick={() => onUse(raw, false)}><Phone size={16} aria-hidden="true" />{phone}</a>;
  }
  return (
    <button type="button" className="phone-link" title="Скопіювати номер" onClick={() => onUse(raw, true)}>
      {phone}<Copy size={14} aria-hidden="true" className="text-ink-muted" />
    </button>
  );
}

// saving — що саме зараз зберігається: результат або 'none' (знімаємо відмітку)
export function ResultButtons({ row, saving, disabled, onPick, grid }) {
  const current = saving === undefined ? row.mark?.result ?? null : saving === 'none' ? null : saving;
  return (
    <span role="group" aria-label="Результат дзвінка" className={grid ? 'grid grid-cols-2 gap-1' : 'flex flex-wrap gap-1'}>
      {RESULTS.map(([key, label]) => {
        const Icon = saving === key ? Loader2 : RESULT_ICON[key];
        return (
          <button
            key={key} type="button" className="result-btn" data-result={key} aria-pressed={current === key} disabled={disabled || saving !== undefined}
            title={current === key ? `${label}. Натисніть ще раз, щоб зняти відмітку` : label} onClick={() => onPick(key)}
          >
            <Icon size={14} aria-hidden="true" className={saving === key ? 'animate-spin' : ''} />{label}
          </button>
        );
      })}
    </span>
  );
}

// Хто відмітив, хто зараз дзвонить, що ще зробити в ClinicCards
export function RowMeta({ row, meId, staffById, now }) {
  const name = (id) => (id === meId ? 'Ви' : shortName(staffById[id]?.name || 'Колега'));
  const calling = row.calling && row.calling.staffId !== meId ? row.calling : null;
  return (
    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-micro text-ink-muted">
      {calling && (
        <span className="inline-flex items-center gap-1 text-status-progress">
          <PhoneCall size={14} aria-hidden="true" />{name(calling.staffId)} дзвонить · {Math.max(1, Math.round((now - calling.at) / 60_000))} хв
        </span>
      )}
      {row.mark && <span>{name(row.mark.staffId)} · {formatTime(row.mark.at)}</span>}
      {row.ccPending && <span className="inline-flex items-center gap-1"><Loader2 size={14} aria-hidden="true" className="animate-spin" />Ставимо в ClinicCards…</span>}
      {row.needCc && <span className="cc-flag"><AlertTriangle size={14} aria-hidden="true" />Змінити в ClinicCards</span>}
    </span>
  );
}

// Коментар до дзвінка: «Просить на п'ятницю після 15:00». Enter — зберегти, Esc — скасувати
export function Comment({ row, disabled, onSave, label = 'Коментар до дзвінка', placeholder = "Наприклад: просить на п'ятницю" }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const input = useRef(null);
  useEffect(() => { if (editing) input.current?.focus(); }, [editing]);
  if (!row.mark) return null;
  const open = () => { setText(row.mark.comment || ''); setEditing(true); };
  if (editing) {
    const save = async () => {
      if (await onSave(text.trim())) setEditing(false);
    };
    return (
      <span className="flex min-w-0 items-center gap-1">
        <input
          ref={input} value={text} maxLength={500} aria-label={label} placeholder={placeholder}
          className="h-control min-w-0 flex-1 rounded-field border-[1.5px] border-ink-field px-2 text-small"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); save(); }
            if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); }
          }}
        />
        <button type="button" className="btn-primary btn-xs" onClick={save}>Зберегти</button>
        <button type="button" className="btn-ghost btn-xs" onClick={() => setEditing(false)}>Скасувати</button>
      </span>
    );
  }
  return row.mark.comment ? (
    <button type="button" className="flex min-w-0 items-start gap-1 text-left text-small text-ink-soft hover:text-ink" disabled={disabled} title="Змінити коментар" onClick={open}>
      <MessageSquareText size={14} aria-hidden="true" className="mt-0.5 shrink-0" /><span className="min-w-0 break-words">{row.mark.comment}</span>
    </button>
  ) : (
    <button type="button" className="inline-flex items-center gap-1 text-micro font-bold text-ink-muted hover:text-ink" disabled={disabled} onClick={open}>
      <MessageSquareText size={14} aria-hidden="true" />Коментар
    </button>
  );
}
