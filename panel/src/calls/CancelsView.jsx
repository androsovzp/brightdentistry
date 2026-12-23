import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, CalendarX, CheckCheck, Loader2, MessageSquareText, WifiOff } from 'lucide-react';
import { Badge, EmptyState } from '../components/ui.jsx';
import { POLL_MS } from '../api/client.js';
import { doctors, formatPhone } from '../lib/calls.js';
import { filterRows, PERIODS, reasonsFor, summary } from '../lib/cancels.js';
import { shortName } from '../lib/dialogs.js';
import { plural } from '../lib/plural.js';
import { formatMoment, formatVisit } from '../lib/time.js';
import { explain } from './DayView.jsx';
import { Comment, PhoneButton } from './parts.jsx';

const STEP = 100; // рядків за раз: у кожному до восьми кнопок
const KIND = {
  cancelled: ['status-done', CalendarX, 'Скасовано'],
  moved: ['status-progress', CalendarClock, 'Перенесено'],
};
const ASKED = { cancel: 'просили скасувати', reschedule: 'просили перенести' };

function useCancelled(api, days) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const current = useRef(days);
  current.current = days;
  const load = useCallback(async () => {
    try {
      const next = await api.cancelled(days);
      if (next.days !== current.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (days === current.current) setError(e);
    }
  }, [api, days]);
  useEffect(() => {
    setData(null);
    setError(null);
    load();
    const poll = () => { if (document.visibilityState === 'visible') load(); };
    const timer = setInterval(poll, POLL_MS * 2);
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [load]);
  return [data, error, load];
}

function Row({ row, saving, narrow, now, meId, staffById, onPick, onComment, onPhone }) {
  const current = saving === undefined ? row.mark?.reason ?? null : saving === 'none' ? null : saving;
  const who = row.mark && (row.mark.staffId === meId ? 'Ви' : shortName(staffById[row.mark.staffId]?.name || 'Колега'));
  const phones = row.patient.phones.length ? row.patient.phones : [null];
  return (
    <li className="grid gap-x-5 gap-y-2 border-b border-ink-line bg-surface-panel px-4 py-2.5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <div className="grid min-w-0 content-start gap-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><b className="min-w-0">{row.patient.name}</b><Badge def={KIND[row.kind]} /></span>
        <span className="text-small text-ink-muted">
          візит {formatVisit(row.at)} · {row.doctor || 'без лікаря'}{row.title && ` · ${row.title}`}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {phones.map((p) => <PhoneButton key={p || 'none'} raw={p} narrow={narrow} onUse={onPhone} />)}
          {row.noticedAt && <span className="text-micro text-ink-muted">помічено {formatMoment(row.noticedAt, now)}</span>}
        </span>
      </div>
      <div className="grid min-w-0 content-start justify-items-start gap-1.5">
        {(row.asked || row.callNote) && (
          <span className="flex min-w-0 items-start gap-1 text-small text-ink-soft">
            <MessageSquareText size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{[row.asked && `У боті ${ASKED[row.asked]}`, row.callNote && `Після дзвінка: ${row.callNote}`].filter(Boolean).join('. ')}</span>
          </span>
        )}
        <span role="group" aria-label={`Причина: ${row.patient.name}`} className={narrow ? 'grid w-full grid-cols-2 gap-1.5' : 'flex flex-wrap gap-1'}>
          {reasonsFor(row).map(([key, label]) => (
            <button
              key={key} type="button" className="result-btn max-md:justify-center max-md:whitespace-normal max-md:text-center" data-result="reason"
              aria-pressed={current === key} disabled={saving !== undefined}
              title={current === key ? `${label}. Натисніть ще раз, щоб зняти` : label} onClick={() => onPick(row, key, label)}
            >
              {saving === key && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}{label}
            </button>
          ))}
        </span>
        {row.mark && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-micro text-ink-muted">
            <span>{who} · {formatMoment(row.mark.at, now)}</span>
            <Comment row={row} label="Коментар до причини" placeholder="Наприклад: переїхали в інше місто" onSave={(text) => onComment(row, text)} />
          </span>
        )}
      </div>
    </li>
  );
}

const START = { kind: 'cancelled', only: true, doctor: '' };

export function CancelsView({ api, snap, now, narrow, notify }) {
  const [days, setDays] = useState(PERIODS[0][0]);
  const [data, error, load] = useCancelled(api, days);
  const [filters, setFilters] = useState(START);
  const [kept, setKept] = useState(() => new Set());
  const [shown, setShown] = useState(STEP);
  const [saving, setSaving] = useState({});
  const staffById = useMemo(() => Object.fromEntries(snap.staff.map((s) => [s.id, s])), [snap.staff]);

  const reset = () => { setKept(new Set()); setShown(STEP); };
  const set = (patch) => { setFilters({ ...filters, ...patch }); reset(); };
  const rows = data?.rows || [];
  const sum = summary(rows);
  const visible = filterRows(rows, filters, kept);
  const list = doctors(rows);
  const now1 = sum[filters.kind];

  const busy = (visit, value) => setSaving((s) => {
    const next = { ...s };
    if (value === undefined) delete next[visit]; else next[visit] = value;
    return next;
  });

  const undo = async (row, version) => {
    try {
      await api.setReason(row.visit, { reason: row.mark?.reason ?? null, seen: version });
      notify({ text: 'Причину повернуто, як було' });
    } catch (e) {
      notify({ text: `Не вдалося скасувати: ${explain(e)}` });
    }
    load();
  };

  const onPick = async (row, picked, label) => {
    const next = row.mark?.reason === picked ? null : picked;
    busy(row.visit, next ?? 'none');
    try {
      const { version } = await api.setReason(row.visit, { reason: next, seen: row.version });
      setKept((k) => new Set(k).add(row.visit));
      await load();
      notify({
        text: next ? `«${label}» · ${row.patient.name}` : `Причину знято · ${row.patient.name}`,
        action: 'Скасувати', onAction: () => undo(row, version),
      });
    } catch (e) {
      notify({ text: `Не збережено: ${explain(e)}` });
      load();
    }
    busy(row.visit, undefined);
  };

  const onComment = async (row, comment) => {
    try {
      await api.setReason(row.visit, { reason: row.mark.reason, seen: row.version, comment });
      load();
      return true;
    } catch (e) {
      notify({ text: `Коментар не збережено: ${explain(e)}` });
      load();
      return false;
    }
  };

  const onPhone = async (raw, copied) => {
    if (!copied) return;
    try {
      await navigator.clipboard.writeText(formatPhone(raw));
      notify({ text: `Номер скопійовано: ${formatPhone(raw)}` });
    } catch (e) {
      notify({ text: `Не вдалося скопіювати: ${e.message}` });
    }
  };

  let body;
  if (!data && error) {
    body = <EmptyState icon={WifiOff} title="Не вдалося завантажити скасування" action={<button type="button" className="btn-primary btn-xs" onClick={load}>Спробувати ще раз</button>}>{explain(error)}</EmptyState>;
  } else if (!data) {
    body = <div className="grid gap-2 p-4" aria-label="Завантаження">{[1, 2, 3, 4].map((i) => <div key={i} className="skeleton skeleton-shimmer !h-20" />)}</div>;
  } else if (!visible.length) {
    const word = filters.kind === 'cancelled' ? 'Скасованих' : 'Перенесених';
    body = now1.total && filters.only && !filters.doctor
      ? <EmptyState icon={CheckCheck} title="Причини вказано всюди" action={<button type="button" className="btn-secondary btn-xs" onClick={() => set({ only: false })}>Показати всі</button>}>Нові скасування з&apos;являться тут після оновлення розкладу.</EmptyState>
      : <EmptyState icon={CalendarX} title={`${word} візитів немає`}>{filters.doctor ? 'Оберіть іншого лікаря або довший період.' : 'За обраний період у ClinicCards їх немає.'}</EmptyState>;
  } else {
    body = (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ul>
          {visible.slice(0, shown).map((r) => (
            <Row key={r.visit} row={r} saving={saving[r.visit]} narrow={narrow} now={now} meId={snap.meId} staffById={staffById} onPick={onPick} onComment={onComment} onPhone={onPhone} />
          ))}
        </ul>
        {visible.length > shown && (
          <p className="p-3 text-center"><button type="button" className="btn-secondary btn-xs" onClick={() => setShown(shown + STEP)}>Показати ще {Math.min(STEP, visible.length - shown)}</button></p>
        )}
        {data.more && visible.length <= shown && <p className="p-3 text-center text-small text-ink-muted">Показано перші {rows.length} візитів періоду: спершу щойно скасовані.</p>}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-line bg-surface-panel px-4 py-2">
        <button type="button" className="filter-chip" aria-pressed={filters.kind === 'cancelled'} onClick={() => set({ kind: 'cancelled' })}>Скасовані{data && ` · ${sum.cancelled.total}`}</button>
        <button type="button" className="filter-chip" aria-pressed={filters.kind === 'moved'} onClick={() => set({ kind: 'moved' })}>Перенесені{data && ` · ${sum.moved.total}`}</button>
        <button type="button" role="switch" aria-checked={filters.only} className="switch" onClick={() => set({ only: !filters.only })}><i />Лише без причини</button>
        <select className="select-btn max-md:flex-1" aria-label="Період" value={days} onChange={(e) => { setDays(Number(e.target.value)); reset(); }}>
          {PERIODS.map(([n, label]) => <option key={n} value={n}>Останні {label}</option>)}
        </select>
        <select className="select-btn max-w-[15rem] max-md:max-w-none max-md:flex-1" data-active={Boolean(filters.doctor)} aria-label="Лікар" value={filters.doctor} onChange={(e) => set({ doctor: e.target.value })}>
          <option value="">Лікар: усі ({list.length})</option>
          {list.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        {data && now1.total > 0 && (
          <span className="ml-auto text-small text-ink-muted max-md:ml-0 max-md:w-full">
            причину вказано для {now1.total - now1.left} з {plural(now1.total, 'візиту', 'візитів', 'візитів')}
            {filters.kind === 'moved' && ', для перенесених вона необов\'язкова'}
          </span>
        )}
      </div>
      {body}
    </div>
  );
}
