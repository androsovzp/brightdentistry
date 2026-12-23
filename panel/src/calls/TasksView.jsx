import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban, CalendarClock, CalendarX, Check, CheckCircle2, CircleDot, CircleSlash, Clock, ClipboardCheck, Loader2, MessageCircleOff, PhoneCall, WifiOff,
} from 'lucide-react';
import { Badge, EmptyState } from '../components/ui.jsx';
import { POLL_MS } from '../api/client.js';
import { REASONS } from '../lib/calls.js';
import { shortName } from '../lib/dialogs.js';
import { formatMoment, formatVisit } from '../lib/time.js';
import { explain } from './DayView.jsx';
import { PhoneButton } from './parts.jsx';

const ICON = { cancel: CalendarX, reschedule: CalendarClock, call_me: PhoneCall, undelivered: MessageCircleOff, no_response: Clock, not_connected: CircleSlash };
const STATUS = {
  open: ['status-new', CircleDot, 'Нове'],
  in_progress: ['status-progress', Loader2, 'У роботі'],
  done: ['status-success', CheckCircle2, 'Виконано'],
  dismissed: ['status-done', Ban, 'Відхилено'],
};
const REFUSED = { taken: 'це завдання вже в роботі в колеги', handled: 'це завдання вже опрацювали' };

// Активні завдання опитуємо так само, як список дня. Лічильник вкладки бере їхню кількість
export function useTasks(api, which, onCount) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const current = useRef(which);
  current.current = which;
  const load = useCallback(async () => {
    if (!which) return; // вимкнено: вкладку завдань відкрито й вона опитує сама
    try {
      const next = await api.callTasks(which);
      if (next.state !== current.current) return;
      setData(next);
      setError(null);
      if (which === 'active') onCount?.(next.tasks.length);
    } catch (e) {
      if (which === current.current) setError(e);
    }
  }, [api, which, onCount]);
  useEffect(() => {
    setData(null);
    if (!which) return undefined;
    load();
    const poll = () => { if (document.visibilityState === 'visible') load(); };
    const timer = setInterval(poll, POLL_MS * 2);
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [load]);
  return [data, error, load];
}

function Task({ task, meId, staffById, now, narrow, busy, onAction, onPhone }) {
  const Icon = ICON[task.reason] || PhoneCall;
  const mine = task.assigneeId === meId;
  const who = task.assigneeId ? (mine ? 'Ви' : shortName(staffById[task.assigneeId]?.name || 'Колега')) : null;
  const finished = task.status === 'done' || task.status === 'dismissed';
  const visit = task.visit
    ? `візит ${formatVisit(task.visit.at)} · ${task.visit.doctor}${task.visit.gone ? ' · зник з розкладу' : ` · ${task.visit.statusLabel}`}`
    : 'без візиту';
  const button = (action, label, cls = 'btn-secondary') => (
    <button type="button" className={`${cls} btn-xs`} disabled={busy} onClick={() => onAction(task, action)}>{label}</button>
  );
  let actions = null;
  if (!finished) {
    if (task.status === 'in_progress' && !mine) actions = button('grab', 'Взяти собі');
    else {
      actions = (
        <>
          {task.status === 'open' && button('take', 'Взяти', 'btn-primary')}
          {button('done', <><Check size={16} aria-hidden="true" />Виконано</>)}
          {button('dismiss', 'Відхилити', 'btn-ghost')}
        </>
      );
    }
  }
  return (
    <div className={`flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-ink-line bg-surface-panel px-4 py-2.5 ${finished ? 'opacity-80' : ''}`}>
      <div className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="avatar"><Icon size={16} aria-hidden="true" /></span>
          <b className="min-w-0">{REASONS[task.reason]?.[0] || task.reason}: {task.patient.name}</b>
        </span>
        <span className="text-small text-ink-muted">
          {visit} · {formatMoment(task.createdAt, now)}{who && ` · ${finished ? '' : 'взяв: '}${who}`}
        </span>
        {/* Подробиці прохання з кабінету: причина, зручний час, коментар */}
        {task.wish?.map((line) => <span key={line} className="text-small text-ink [overflow-wrap:anywhere]">{line}</span>)}
        {task.outcome && <span className="text-small text-ink-soft">{task.outcome}</span>}
        <span className="flex flex-wrap items-center gap-2">
          <Badge def={STATUS[task.status]} />
          {(task.patient.phones.length ? task.patient.phones : [null]).map((p) => (
            <PhoneButton key={p || 'none'} raw={p} narrow={narrow} onUse={(raw, copied) => onPhone(raw, copied)} />
          ))}
        </span>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
    </div>
  );
}

export function TasksView({ api, snap, now, narrow, notify, onCount }) {
  const [which, setWhich] = useState('active');
  const [data, error, load] = useTasks(api, which, onCount);
  const [busy, setBusy] = useState(null);
  const staffById = useMemo(() => Object.fromEntries(snap.staff.map((s) => [s.id, s])), [snap.staff]);

  const onAction = async (task, action) => {
    setBusy(task.id);
    try {
      await api.taskAction(task.id, action);
      notify({ text: { take: 'Завдання взято', grab: 'Завдання взято', done: 'Позначено виконаним', dismiss: 'Завдання відхилено' }[action] });
    } catch (e) {
      notify({ text: `Не збережено: ${REFUSED[e?.detail] || explain(e)}` });
    }
    setBusy(null);
    load();
  };
  const onPhone = async (raw, copied) => {
    if (!copied) return;
    try {
      await navigator.clipboard.writeText(raw);
      notify({ text: 'Номер скопійовано' });
    } catch (e) {
      notify({ text: `Не вдалося скопіювати: ${e.message}` });
    }
  };

  let body;
  if (!data && error) {
    body = <EmptyState icon={WifiOff} title="Не вдалося завантажити завдання" action={<button type="button" className="btn-primary btn-xs" onClick={load}>Спробувати ще раз</button>}>{explain(error)}</EmptyState>;
  } else if (!data) {
    body = <div className="grid gap-2 p-4">{[1, 2, 3, 4].map((i) => <div key={i} className="skeleton skeleton-shimmer !h-14" />)}</div>;
  } else if (!data.tasks.length) {
    body = which === 'active'
      ? <EmptyState icon={ClipboardCheck} title="Відкритих завдань немає">Тут з'являться прохання передзвонити, перенести чи скасувати візит і нагадування, які не дійшли.</EmptyState>
      : <EmptyState icon={ClipboardCheck} title="Опрацьованих завдань ще немає" />;
  } else {
    body = (
      <div className="min-h-0 flex-1 overflow-y-auto">
        {data.tasks.map((t) => <Task key={t.id} task={t} meId={snap.meId} staffById={staffById} now={now} narrow={narrow} busy={busy === t.id} onAction={onAction} onPhone={onPhone} />)}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-line bg-surface-panel px-4 py-2">
        <button type="button" className="filter-chip" aria-pressed={which === 'active'} onClick={() => setWhich('active')}>Відкриті й у роботі</button>
        <button type="button" className="filter-chip" aria-pressed={which === 'done'} onClick={() => setWhich('done')}>Опрацьовані</button>
        <span className="text-small text-ink-muted max-md:w-full">Прохання пацієнтів і нагадування, що не дійшли, на будь-який день. Ті самі, що в черзі дзвінків у боті.</span>
      </div>
      {body}
    </div>
  );
}
