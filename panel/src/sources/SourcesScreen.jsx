import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle, Archive, ArchiveRestore, Copy, Download, Info, Lock, Pencil, Plus, QrCode, RefreshCw,
} from 'lucide-react';
import { ActionMenu, Confirm, EmptyState, IconButton, Modal } from '../components/ui.jsx';
import { formatInt, longDay } from '../lib/stats.js';
import {
  CATEGORIES, CATEGORY_LABEL, conversion, groupSources, LABEL_MAX, labelError, PERIODS, periodOf, qrName, unknownShare,
} from '../lib/sources.js';

const copy = (text) => navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('браузер не дає копіювати'));
const sub = (text) => <span className="ml-1 text-micro font-medium text-ink-muted">{text}</span>;

// #/sources — 30 днів, #/sources/90, #/sources/all. Бачать усі працівники, змінює лише головний адміністратор
export function SourcesScreen({ api, snap, route, navigate, notify }) {
  const period = periodOf(route[1]);
  const head = snap.role === 'head';
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [archived, setArchived] = useState(false);
  const [dialog, setDialog] = useState(null); // { kind: 'qr' | 'new' | 'rename' | 'archive', source }
  const latest = useRef(0);

  const load = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const next = await api.sources(period.days);
      if (mine !== latest.current) return null;
      setData(next);
      setError(null);
      setLoading(false);
      return next;
    } catch (e) {
      if (mine !== latest.current) return null;
      setError(e);
      setLoading(false);
      return null;
    }
  }, [api, period.days]);
  useEffect(() => { load(); }, [load]);

  const copyLink = async (s) => {
    try {
      await copy(s.link);
      notify({ text: 'Посилання скопійовано' });
    } catch (e) { notify({ text: `Не вдалося скопіювати: ${e.message}` }); }
  };

  const change = async (s, patch, done) => {
    try {
      await api.changeSource(s.id, patch);
      notify({ text: done });
    } catch (e) {
      notify({ text: e.detail === 'label' && patch.active ? 'Не вдалося повернути: активне джерело з такою назвою вже є. Спершу перейменуйте одне з них.' : `Не вдалося: ${e.message}` });
    }
    load();
  };

  if (!data) {
    return error ? (
      <EmptyState icon={AlertTriangle} title="Не вдалося завантажити джерела" action={<button type="button" className="btn-secondary btn-xs" onClick={load}><RefreshCw size={16} aria-hidden="true" />Спробувати ще раз</button>}>
        {error.message}
      </EmptyState>
    ) : <Skeleton />;
  }

  const groups = groupSources(data.sources, { archived });
  const archivedCount = data.sources.filter((s) => !s.active).length;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-content gap-4 p-4 max-md:p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Період">
            {PERIODS.map((p) => (
              <button key={p.key} type="button" className="filter-chip" aria-pressed={p.key === period.key} onClick={() => navigate(`sources/${p.key}`)}>{p.label}</button>
            ))}
          </div>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {archivedCount > 0 && (
              <button type="button" role="switch" className="switch" aria-checked={archived} onClick={() => setArchived((a) => !a)}>
                <i aria-hidden="true" />Архів ({archivedCount})
              </button>
            )}
            <button type="button" className="btn-ghost btn-xs" onClick={load} disabled={loading} aria-label="Оновити числа">
              <RefreshCw size={16} aria-hidden="true" className={loading ? 'animate-spin' : ''} /><span className="max-lg:sr-only">Оновити</span>
            </button>
            {head && (
              <button type="button" className="btn-primary btn-xs" onClick={() => setDialog({ kind: 'new' })}>
                <Plus size={16} aria-hidden="true" />Нове посилання
              </button>
            )}
          </span>
        </div>

        {error && <p className="flex items-center gap-1.5 text-small font-bold text-status-error" role="alert"><AlertTriangle size={16} aria-hidden="true" />Не вдалося оновити: {error.message}. Нижче — попередні числа.</p>}
        {!data.bot && (
          <p className="flex items-center gap-1.5 rounded-thumb border border-status-attention-line bg-status-attention-soft px-3 py-2 text-small font-bold text-status-attention-ink" role="status">
            <AlertTriangle size={16} aria-hidden="true" />Telegram зараз не відповідає, тому посилань і QR-кодів немає. Числа — актуальні.
          </p>
        )}

        <div className={`grid gap-4 transition-opacity duration-base ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Fact label={`Нові люди в боті${period.days ? ` за ${period.label}` : ''}`} value={formatInt(data.total)} />
            <Fact label="З відомим джерелом" value={formatInt(data.total - data.unknown)} />
            <Fact label="Без джерела" value={formatInt(data.unknown)} hint={`${unknownShare(data)} нових: прийшли без міченого посилання`} />
          </dl>

          {groups.length ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Джерело</th>
                    <th scope="col" className="!text-right" title="Різні люди, що відкрили бота за цим посиланням">Входи</th>
                    <th scope="col" className="!text-right" title="Уперше прийшли в бот із цим джерелом">Нові</th>
                    <th scope="col" className="!text-right">Прив&apos;язали картку</th>
                    <th scope="col" className="!text-right">Запит на запис</th>
                    <th scope="col"><span className="sr-only">Дії</span></th>
                  </tr>
                </thead>
                {groups.map((g) => (
                  <tbody key={g.id}>
                    <tr className="row-group"><td colSpan={6}>{g.label}</td></tr>
                    {g.rows.map((s) => (
                      <SourceRow
                        key={s.id} s={s} head={head} onCopy={() => copyLink(s)} onQr={() => setDialog({ kind: 'qr', source: s })}
                        onRename={() => setDialog({ kind: 'rename', source: s })}
                        onArchive={() => setDialog({ kind: 'archive', source: s })}
                        onRestore={() => change(s, { active: true }, `«${s.label}» знову записує джерело`)}
                      />
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
          ) : <p className="text-small text-ink-muted">Мічених посилань ще немає.</p>}

          <div className="grid gap-1 text-small text-ink-soft">
            <p className="flex gap-1.5"><Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span><b className="text-ink">Нові</b> — люди, які вперше прийшли в бот за цим посиланням і не з працівників. Джерело людини не змінюється: перше лишається назавжди. <b className="text-ink">Прив&apos;язали картку</b> — уже будь-коли, <b className="text-ink">запит на запис</b> — за той самий період.</span>
            </p>
            <p className="pl-[22px]"><b className="text-ink">Входи</b> — усі, хто відкрив бота за посиланням, навіть якщо вже був у боті. «{CATEGORY_LABEL.entry}» рахує лише входи.</p>
          </div>
        </div>
      </div>

      {dialog?.kind === 'qr' && <QrDialog api={api} source={dialog.source} onCopy={() => copyLink(dialog.source)} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'new' && (
        <SourceForm
          api={api} sources={data.sources} onClose={() => setDialog(null)}
          onDone={async (id, label) => {
            notify({ text: `Посилання «${label}» створено` });
            const next = await load();
            const created = next?.sources.find((s) => s.id === id);
            if (created?.link) setDialog({ kind: 'qr', source: created });
          }}
        />
      )}
      {dialog?.kind === 'rename' && (
        <SourceForm api={api} sources={data.sources} source={dialog.source} onClose={() => setDialog(null)} onDone={() => { notify({ text: 'Назву змінено' }); load(); }} />
      )}
      {dialog?.kind === 'archive' && (
        <Confirm
          title={`Прибрати «${dialog.source.label}» в архів?`} action="В архів" danger onClose={() => setDialog(null)}
          onConfirm={() => change(dialog.source, { active: false }, `«${dialog.source.label}» в архіві`)}
        >
          Посилання перестане записувати джерело: хто прийде за ним, потрапить у «Без джерела», а бот для них працюватиме як звичайно.
          Числа за минулі дні збережуться. Повернути з архіву можна будь-коли.
        </Confirm>
      )}
    </div>
  );
}

function Fact({ label, value, hint }) {
  return (
    <div className="grid content-start gap-0.5 rounded-card border border-ink-line bg-surface-panel p-4 max-md:p-3">
      <dt className="text-micro font-medium text-ink-muted">{label}</dt>
      <dd className="text-h3 font-extrabold">{value}</dd>
      {hint && <dd className="text-micro font-medium text-ink-soft">{hint}</dd>}
    </div>
  );
}

function SourceRow({ s, head, onCopy, onQr, onRename, onArchive, onRestore }) {
  const entry = s.category === 'entry';
  const share = conversion(s);
  const dash = <span className="text-ink-muted" title="Лише спосіб входу: джерело людини не змінює">—</span>;
  return (
    <tr className={s.active ? '' : 'opacity-70'}>
      <td className="min-w-[16rem] py-1.5">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-row-strong">{s.label}</span>
          {!s.active && <span className="status status-done"><Archive aria-hidden="true" />В архіві</span>}
          {s.system && <span className="status status-done" title="Бот ставить сам, коли пацієнт прив'язує картку за персональним запрошенням"><Lock aria-hidden="true" />Службове</span>}
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1 text-micro text-ink-muted">
          {s.link && s.active ? (
            <button type="button" className="phone-link -ml-1 min-w-0 font-medium" title="Скопіювати посилання" onClick={onCopy}>
              <span className="truncate">{s.link.replace(/^https:\/\//, '')}</span><Copy size={14} aria-hidden="true" className="shrink-0" /><span className="sr-only">Скопіювати</span>
            </button>
          ) : <span className="font-mono">s_{s.code}</span>}
          {s.createdBy && <span className="shrink-0">· {longDay(s.createdAt)}, {s.createdBy}</span>}
        </span>
      </td>
      <td className="num text-right">{formatInt(s.entries)}</td>
      <td className="num text-right">{entry ? dash : formatInt(s.new)}</td>
      <td className="num text-right">{entry ? dash : <>{formatInt(s.linked)}{s.new > 0 && sub(share.linked)}</>}</td>
      <td className="num text-right">{entry ? dash : <>{formatInt(s.booked)}{s.new > 0 && sub(share.booked)}</>}</td>
      <td className="w-px">
        <span className="flex items-center justify-end gap-1">
          {s.link && s.active && <IconButton icon={QrCode} label={`QR-код: ${s.label}`} className="btn-ghost" onClick={onQr} />}
          {head && (
            <ActionMenu label={`Дії: ${s.label}`} items={[
              { label: 'Перейменувати', icon: Pencil, onSelect: onRename },
              s.active
                ? { label: 'В архів', icon: Archive, onSelect: onArchive, danger: true, disabled: s.system, hint: s.system ? 'службове' : null }
                : { label: 'Повернути з архіву', icon: ArchiveRestore, onSelect: onRestore },
            ]} />
          )}
        </span>
      </td>
    </tr>
  );
}

function QrDialog({ api, source, onCopy, onClose }) {
  return (
    <Modal title={`QR-код: ${source.label}`} onClose={onClose}>
      <img src={api.qrUrl(source.id, 'svg')} alt={`QR-код посилання ${source.link}`} width={240} height={240} className="mx-auto h-60 w-60 rounded-thumb border border-ink-line bg-white" />
      <button type="button" className="phone-link mx-auto max-w-full text-small" title="Скопіювати посилання" onClick={onCopy}>
        <span className="truncate">{source.link}</span><Copy size={14} aria-hidden="true" className="shrink-0" /><span className="sr-only">Скопіювати</span>
      </button>
      <p className="text-small text-ink-soft">SVG — для друку будь-якого розміру. PNG — для соцмереж і месенджерів.</p>
      <div className="confirm-actions">
        <button type="button" className="btn-ghost btn-xs mr-auto" onClick={onClose}>Закрити</button>
        <a className="btn-secondary btn-xs" href={api.qrUrl(source.id, 'svg', true)} download={qrName(source, 'svg')}><Download size={16} aria-hidden="true" />SVG</a>
        <a className="btn-primary btn-xs" href={api.qrUrl(source.id, 'png', true)} download={qrName(source, 'png')}><Download size={16} aria-hidden="true" />PNG</a>
      </div>
    </Modal>
  );
}

// Нове посилання (без source) або нова назва наявного
function SourceForm({ api, sources, source = null, onClose, onDone }) {
  const [category, setCategory] = useState(source?.category || 'organic');
  const [label, setLabel] = useState(source?.label || '');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const id = useId();
  const problem = labelError(label, sources, source?.id ?? null);
  const shown = touched ? problem : null;

  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (problem || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      if (source) {
        await api.changeSource(source.id, { label: label.trim() });
        onClose();
        onDone();
      } else {
        const { id: created } = await api.createSource({ category, label: label.trim() });
        onClose();
        onDone(created, label.trim());
      }
    } catch (err) {
      setFailure(err.detail === 'label' ? 'Таке джерело вже є: у звітах їх не розрізнити' : err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title={source ? 'Нова назва' : 'Нове посилання'} onClose={onClose}>
      <form className="grid gap-3" onSubmit={submit} noValidate>
        {!source && (
          <fieldset className="grid gap-1">
            <legend className="field-label">Що це за джерело</legend>
            <div role="radiogroup" className="-mx-1.5 grid max-h-[40dvh] gap-0.5 overflow-y-auto p-1">
              {CATEGORIES.map(([value, title, hint]) => (
                <label key={value} className={`menu-item cursor-pointer items-start py-1.5 has-[:focus-visible]:shadow-focus ${category === value ? 'bg-surface-selected text-pink-800' : ''}`}>
                  <input type="radio" name="category" className="mt-1 h-4 w-4 shrink-0 accent-pink-600" checked={category === value} onChange={() => setCategory(value)} />
                  <span className="grid min-w-0"><span>{title}</span><span className="text-micro font-medium text-ink-muted">{hint}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div>
          <label className="field-label" htmlFor={`${id}-label`}>Назва в звітах</label>
          <input
            id={`${id}-label`} className="field w-full" value={label} maxLength={LABEL_MAX} autoComplete="off" placeholder="Напр., Реклама в Instagram — січень"
            aria-invalid={Boolean(shown)} aria-describedby={`${id}-hint`} onChange={(e) => { setLabel(e.target.value); setFailure(null); }} onBlur={() => setTouched(true)}
          />
          {shown || failure
            ? <p id={`${id}-hint`} className="field-error" role="alert"><AlertTriangle size={16} aria-hidden="true" />{shown || failure}</p>
            : <p id={`${id}-hint`} className="field-hint">{source ? 'Посилання й QR-код не зміняться.' : 'Посилання й QR-код з’являться одразу. Категорію потім не змінити.'}</p>}
        </div>
        <div className="confirm-actions">
          <button type="button" className="btn-secondary btn-xs" onClick={onClose}>Скасувати</button>
          <button type="submit" className="btn-primary btn-xs" disabled={busy || (Boolean(source) && label.trim() === source.label)}>{source ? 'Зберегти' : 'Створити'}</button>
        </div>
      </form>
    </Modal>
  );
}

function Skeleton() {
  return (
    <div className="mx-auto grid w-full max-w-content gap-4 p-4" aria-busy="true" aria-label="Завантажуємо джерела">
      <div className="h-control w-1/2 animate-pulse rounded-full bg-surface-skeleton" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => <div key={i} className="h-24 animate-pulse rounded-card bg-surface-skeleton" />)}
      </div>
      <div className="h-96 animate-pulse rounded-card bg-surface-skeleton" />
    </div>
  );
}
