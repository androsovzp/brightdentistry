import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarX, CheckCheck, ChevronLeft, ChevronRight, Copy, RefreshCw, Search, SearchX, Users, WifiOff,
} from 'lucide-react';
import { EmptyState, IconButton } from '../components/ui.jsx';
import { POLL_MS } from '../api/client.js';
import {
  copyText, dayLabel, doctors, filterRows, formatPhone, groupByDoctor, REASONS, RESULT_LABEL, sharedPhones, shiftDay, summary, vanished,
} from '../lib/calls.js';
import { plural } from '../lib/plural.js';
import { formatTime } from '../lib/time.js';
import { CcStatus, Comment, PhoneButton, ReasonBadge, ResultButtons, RowMeta } from './parts.jsx';

// Відмова сервера — словами для екрана дзвінків
export function explain(e) {
  if (e?.detail === 'changed') return 'рядок щойно змінив колега, перевірте його ще раз';
  return e?.message || 'невідома помилка';
}

// Список дня з опитуванням, поки екран відкритий. Відповідь іншого дня (користувач уже перегорнув) не показуємо
function useDay(api, day) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const current = useRef(day);
  current.current = day;
  const load = useCallback(async () => {
    try {
      const next = await api.callsDay(day);
      if (next.day !== current.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (day === current.current) setError(e);
    }
  }, [api, day]);
  useEffect(() => {
    setData(null);
    setError(null);
    load();
    const poll = () => { if (document.visibilityState === 'visible') load(); };
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [load]);
  return [data, error, load];
}

const copy = (text) => navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('браузер не дає копіювати'));

function Summary({ day, today, sum, narrow, go }) {
  const tomorrow = shiftDay(today, 1);
  const tiles = [[sum.total, 'візитів'], [sum.confirmed, narrow ? 'підтвердили' : 'уже підтверджено'], [sum.toCall, narrow ? 'дзвонити' : 'треба подзвонити'], [sum.left, 'лишилося', true]];
  return (
    <div className="calls-bar">
      <div className="flex flex-wrap items-center gap-1">
        <IconButton icon={ChevronLeft} label="Попередній день" className="btn-ghost" onClick={() => go(shiftDay(day, -1))} />
        <span className="min-w-[10.5rem] text-center text-row-strong first-letter:uppercase">{dayLabel(day, narrow)}</span>
        <IconButton icon={ChevronRight} label="Наступний день" className="btn-ghost" onClick={() => go(shiftDay(day, 1))} />
        {day !== tomorrow && <button type="button" className="btn-ghost btn-xs" onClick={() => go(tomorrow)}>Завтра</button>}
        {day !== today && <button type="button" className="btn-ghost btn-xs" onClick={() => go(today)}>Сьогодні</button>}
        <input
          type="date" value={day} aria-label="Інша дата" title="Інша дата"
          className="h-control rounded-field border-[1.5px] border-ink-field bg-white px-2 text-sm"
          onChange={(e) => e.target.value && go(e.target.value)}
        />
      </div>
      <div className="calls-tiles">
        {tiles.map(([n, label, hl]) => <div key={label} className="calls-tile" data-hl={Boolean(hl)}><b>{n}</b><span>{label}</span></div>)}
      </div>
      {sum.toCall > 0 && (
        <div className="grid gap-1">
          <span className="text-micro text-ink-muted tabular-nums">опрацьовано {sum.done} з {sum.toCall}</span>
          <span className="progress" role="progressbar" aria-label="Опрацьовано дзвінків" aria-valuemin={0} aria-valuemax={sum.toCall} aria-valuenow={sum.done}>
            <i style={{ width: `${Math.round((sum.done / sum.toCall) * 100)}%` }} />
          </span>
        </div>
      )}
    </div>
  );
}

function Filters({ rows, sum, filters, setFilters, onRefresh, refreshing, onCopy }) {
  const set = (patch) => setFilters({ ...filters, ...patch });
  const reasons = Object.keys(REASONS).filter((k) => rows.some((r) => r.reason === k));
  const list = doctors(rows);
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-ink-line bg-surface-panel px-4 py-2">
      <button type="button" role="switch" aria-checked={filters.only} className="switch" onClick={() => set({ only: !filters.only })}>
        <i />Лише ті, кому треба подзвонити
      </button>
      <select className="select-btn max-w-[15rem] max-md:max-w-none max-md:flex-1" data-active={Boolean(filters.doctor)} aria-label="Лікар" value={filters.doctor} onChange={(e) => set({ doctor: e.target.value })}>
        <option value="">Лікар: усі ({list.length})</option>
        {list.map((d) => <option key={d} value={d}>{d}</option>)}
      </select>
      <select className="select-btn max-w-[15rem] max-md:max-w-none max-md:flex-1" data-active={Boolean(filters.reason)} aria-label="Причина дзвінка" value={filters.reason} onChange={(e) => set({ reason: e.target.value })}>
        <option value="">Причина: усі</option>
        {reasons.map((k) => <option key={k} value={k}>{REASONS[k][0]}</option>)}
      </select>
      <label className="flex h-control w-56 min-w-0 items-center gap-1.5 rounded-field border-[1.5px] border-ink-field bg-white px-2.5 text-ink-muted focus-within:border-pink-600 focus-within:ring-[3px] focus-within:ring-pink-100 max-md:w-full">
        <Search size={16} aria-hidden="true" className="shrink-0" />
        <input type="search" value={filters.query} onChange={(e) => set({ query: e.target.value })} aria-label="Пошук пацієнта: ім'я або телефон" placeholder="Ім'я або телефон" className="w-full min-w-0 bg-transparent text-sm text-ink placeholder:text-ink-muted focus-visible:!shadow-none" />
      </label>
      {sum.cc > 0 && (
        <button type="button" className="filter-chip" aria-pressed={filters.cc} onClick={() => set({ cc: !filters.cc })}>
          Змінити в ClinicCards · {sum.cc}
        </button>
      )}
      <span className="ml-auto flex gap-1.5">
        <button type="button" className="btn-secondary btn-xs" disabled={refreshing} onClick={onRefresh} title="Свіжий розклад дня з ClinicCards">
          <RefreshCw size={16} aria-hidden="true" className={refreshing ? 'animate-spin' : ''} /><span className="max-lg:sr-only">Оновити з ClinicCards</span>
        </button>
        <button type="button" className="btn-secondary btn-xs" disabled={!sum.left} onClick={onCopy} title="Кому ще дзвонити: час, ім'я, телефон">
          <Copy size={16} aria-hidden="true" /><span className="max-lg:sr-only">Копіювати список</span>
        </button>
      </span>
    </div>
  );
}

function Family({ list }) {
  if (!list) return null;
  const text = list.map((o) => `${o.name}, ${formatTime(o.at)}`).join('; ');
  return <span className="inline-flex items-center gap-1 text-micro text-status-progress" title={`Той самий номер: ${text}`}><Users size={14} aria-hidden="true" />спільний номер: {text}</span>;
}

function Ghost({ row, narrow, onDrop }) {
  const body = (
    <>
      <span className="text-small text-ink-muted">Візит перенесли або скасували в ClinicCards, поки екран був відкритий.</span>
      <button type="button" className="btn-ghost btn-xs justify-self-start" onClick={() => onDrop(row.visit)}>Прибрати з дзвінків</button>
    </>
  );
  if (narrow) {
    return <div className="call-card call-ghost"><b><span className="num">{formatTime(row.at)}</span> · {row.patient.name}</b>{body}</div>;
  }
  return (
    <tr className="call-ghost">
      <td className="num !align-top !pt-2.5"><b>{formatTime(row.at)}</b></td>
      <td className="!align-top !py-1.5"><b>{row.patient.name}</b></td>
      <td colSpan={2} className="py-1.5"><span className="flex flex-wrap items-center gap-2">{body}</span></td>
    </tr>
  );
}

function CallRow({ row, ctx }) {
  const { narrow, meId, staffById, now, saving, family, onPick, onPhone, onComment } = ctx;
  const busy = Boolean(row.calling && row.calling.staffId !== meId);
  const phones = row.patient.phones.length ? row.patient.phones : [null];
  const dim = row.kind === 'confirmed';
  const result = dim
    ? <span className="text-small text-ink-muted">дзвонити не треба</span>
    : <ResultButtons row={row} saving={saving[row.visit]} disabled={busy} grid={narrow} onPick={(r) => onPick(row, r)} />;
  const meta = (
    <>
      <RowMeta row={row} meId={meId} staffById={staffById} now={now} />
      <Comment row={row} disabled={busy} onSave={(text) => onComment(row, text)} />
    </>
  );
  const phone = phones.map((p) => <PhoneButton key={p || 'none'} raw={p} narrow={narrow} onUse={(raw, copied) => onPhone(row, raw, copied)} />);
  if (narrow) {
    return (
      <div className={`call-card ${dim ? 'call-dim' : ''}`} data-busy={busy}>
        <div className="flex items-baseline gap-2"><b className="num">{formatTime(row.at)}</b><b className="min-w-0">{row.patient.name}</b></div>
        <span className="text-small text-ink-muted">{row.title}</span>
        <span className="flex flex-wrap items-center gap-1.5"><ReasonBadge row={row} /><CcStatus row={row} /></span>
        <Family list={family[row.visit]} />
        {!dim && <div className="grid gap-1.5">{phone}</div>}
        {result}
        {meta}
      </div>
    );
  }
  return (
    <tr className={dim ? 'call-dim' : ''} data-busy={busy}>
      <td className="num !align-top !pt-2.5"><b>{formatTime(row.at)}</b></td>
      <td className="min-w-[13rem] !align-top !py-1.5 whitespace-normal">
        <b className="block leading-tight">{row.patient.name}</b>
        <span className="flex flex-wrap items-center gap-x-2">{phone}<span className="text-small text-ink-muted">{row.title}</span></span>
        <Family list={family[row.visit]} />
      </td>
      <td className="!align-top !py-1.5"><span className="grid justify-items-start gap-1"><ReasonBadge row={row} /><CcStatus row={row} /></span></td>
      <td className="!align-top !py-1.5"><div className="grid justify-items-start gap-1">{result}{meta}</div></td>
    </tr>
  );
}

function GroupHead({ group, narrow }) {
  const parts = (
    <>
      <span>Лікар {group.doctor}</span>
      <span className="text-micro text-ink-muted">{plural(group.total, 'візит', 'візити', 'візитів')}</span>
      <span className={`text-micro ${group.left ? 'text-pink-800' : 'text-status-success'}`}>{group.left ? `лишилося ${group.left}` : 'усе опрацьовано'}</span>
      {group.cc > 0 && <span className="cc-flag">{group.cc} змінити в ClinicCards</span>}
    </>
  );
  if (narrow) return <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-1 pt-2 text-small font-extrabold">{parts}</div>;
  return <tr className="row-group"><td colSpan={4}><span className="flex flex-wrap items-center gap-x-3">{parts}</span></td></tr>;
}

const Skeleton = () => (
  <div className="grid gap-2 p-4" aria-label="Завантаження">
    {Array.from({ length: 6 }, (_, i) => <div key={i} className={`skeleton skeleton-shimmer !h-9 ${['w-full', 'w-11/12', 'w-10/12'][i % 3]}`} />)}
  </div>
);

export function DayView({ api, snap, day, today, navigate, notify, narrow, now }) {
  const [data, error, load] = useDay(api, day);
  const [filters, setFilters] = useState({ only: true, doctor: '', reason: '', query: '', cc: false });
  const [saving, setSaving] = useState({});
  const [ghosts, setGhosts] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const before = useRef({ day: null, rows: [] });
  const staffById = useMemo(() => Object.fromEntries(snap.staff.map((s) => [s.id, s])), [snap.staff]);
  const go = (key) => navigate(`calls/${key}`);

  // Візит зник із розкладу, поки екран відкритий: не прибираємо рядок мовчки
  useEffect(() => {
    if (!data) return;
    const gone = before.current.day === data.day ? vanished(before.current.rows, data.rows) : [];
    if (before.current.day !== data.day) setGhosts([]);
    before.current = { day: data.day, rows: data.rows };
    if (!gone.length) return;
    setGhosts((all) => [...all.filter((g) => !gone.some((x) => x.visit === g.visit)), ...gone]);
    notify({ text: gone.length === 1 ? `Візит змінився в ClinicCards: ${gone[0].patient.name}` : `${gone.length} візити змінилися в ClinicCards` });
  }, [data, notify]);

  const rows = data?.rows || [];
  const sum = summary(rows);
  const family = useMemo(() => sharedPhones(rows), [rows]);
  const visible = filterRows(rows, filters);
  const ghostsShown = ghosts.filter((g) => !rows.some((r) => r.visit === g.visit) && filterRows([g], { ...filters, only: false }).length);
  const groups = groupByDoctor([...visible, ...ghostsShown.map((g) => ({ ...g, ghost: true }))], rows);

  const busy = (visit, value) => setSaving((s) => {
    const next = { ...s };
    if (value === undefined) delete next[visit]; else next[visit] = value;
    return next;
  });

  const undo = async (row, prev, version) => {
    try {
      await api.markCall(row.visit, { result: prev, seen: version });
      notify({ text: 'Відмітку повернуто' });
    } catch (e) {
      notify({ text: `Не вдалося скасувати: ${explain(e)}` });
    }
    load();
  };

  const onPick = async (row, picked) => {
    const prev = row.mark?.result ?? null;
    const next = prev === picked ? null : picked;
    busy(row.visit, next ?? 'none');
    try {
      const { version } = await api.markCall(row.visit, { result: next, seen: row.version });
      await load();
      notify({
        text: next ? `«${RESULT_LABEL[next]}» · ${row.patient.name}` : `Відмітку знято · ${row.patient.name}`,
        action: 'Скасувати', onAction: () => undo(row, prev, version),
      });
    } catch (e) {
      notify({ text: `Не збережено: ${explain(e)}` });
      load();
    }
    busy(row.visit, undefined);
  };

  const onComment = async (row, comment) => {
    try {
      await api.markCall(row.visit, { result: row.mark.result, seen: row.version, comment });
      load();
      return true;
    } catch (e) {
      notify({ text: `Коментар не збережено: ${explain(e)}` });
      load();
      return false;
    }
  };

  const onPhone = async (row, raw, copied) => {
    if (copied) {
      try {
        await copy(formatPhone(raw));
        notify({ text: `Номер скопійовано: ${formatPhone(raw)}` });
      } catch (e) {
        notify({ text: `Не вдалося скопіювати: ${e.message}` });
        return;
      }
    }
    try {
      await api.callingNow(row.visit); // колеги бачать «дзвонить», щоб не дзвонити вдвох
    } catch (e) {
      if (e?.detail === 'calling') notify({ text: 'Цьому пацієнтові вже дзвонить колега' });
    }
    load();
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await api.refreshDay(day);
      await load();
      notify({ text: 'Розклад оновлено з ClinicCards' });
    } catch (e) {
      notify({ text: `Не вдалося оновити: ${e.message}` });
    }
    setRefreshing(false);
  };

  const onCopy = async () => {
    try {
      await copy(copyText(rows, day));
      notify({ text: `Скопійовано: ${plural(sum.left, 'пацієнт', 'пацієнти', 'пацієнтів')}` });
    } catch (e) {
      notify({ text: `Не вдалося скопіювати: ${e.message}` });
    }
  };

  let body;
  if (!data && error) {
    body = (
      <EmptyState icon={WifiOff} title="Не вдалося завантажити дзвінки" action={<button type="button" className="btn-primary btn-xs" onClick={load}>Спробувати ще раз</button>}>
        {explain(error)}. Відмітки, зроблені раніше, збережено.
      </EmptyState>
    );
  } else if (!data) {
    body = <Skeleton />;
  } else if (!rows.length && !ghosts.length) {
    body = <EmptyState icon={CalendarX} title="На цей день візитів немає">Якщо це помилка, оновіть розклад з ClinicCards.</EmptyState>;
  } else if (!groups.length) {
    body = (
      <EmptyState icon={SearchX} title="Нікого не знайдено" action={<button type="button" className="btn-secondary btn-xs" onClick={() => setFilters({ only: false, doctor: '', reason: '', query: '', cc: false })}>Показати всіх</button>}>
        Змініть фільтри або пошук.
      </EmptyState>
    );
  } else {
    const ctx = { narrow, meId: snap.meId, staffById, now, saving, family, onPick, onPhone, onComment };
    const drop = (visit) => setGhosts((all) => all.filter((g) => g.visit !== visit));
    body = narrow ? (
      <div className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto bg-surface-app p-2">
        {groups.map((g) => (
          <Fragment key={g.doctor}>
            <GroupHead group={g} narrow />
            {g.rows.map((r) => (r.ghost ? <Ghost key={r.visit} row={r} narrow onDrop={drop} /> : <CallRow key={r.visit} row={r} ctx={ctx} />))}
          </Fragment>
        ))}
      </div>
    ) : (
      <div className="min-h-0 flex-1 overflow-auto bg-surface-panel">
        <table className="data-table calls-table">
          <thead><tr><th>Час</th><th>Пацієнт</th><th>Причина дзвінка · візит у ClinicCards</th><th>Результат дзвінка</th></tr></thead>
          <tbody>
            {groups.map((g) => (
              <Fragment key={g.doctor}>
                <GroupHead group={g} />
                {g.rows.map((r) => (r.ghost ? <Ghost key={r.visit} row={r} onDrop={drop} /> : <CallRow key={r.visit} row={r} ctx={ctx} />))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Summary day={day} today={today} sum={sum} narrow={narrow} go={go} />
      {data && rows.length > 0 && (
        <Filters rows={rows} sum={sum} filters={filters} setFilters={setFilters} onRefresh={onRefresh} refreshing={refreshing} onCopy={onCopy} />
      )}
      {data && sum.toCall > 0 && sum.left === 0 && (
        <div className="flex flex-wrap items-center gap-2.5 border-b border-ink-line bg-status-success-soft px-4 py-2 text-sm font-bold text-status-success" role="status">
          <CheckCheck size={18} aria-hidden="true" />
          <span className="min-w-0 flex-1">
            Усі дзвінки на цей день опрацьовано.
            {sum.cc > 0 && ` Для ${plural(sum.cc, 'запису', 'записів', 'записів')} ще треба змінити статус у ClinicCards.`}
          </span>
          {sum.cc > 0 && !filters.cc && <button type="button" className="btn-secondary btn-xs" onClick={() => setFilters({ ...filters, cc: true })}>Показати {sum.cc}</button>}
        </div>
      )}
      {body}
    </div>
  );
}
