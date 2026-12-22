import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, ChevronLeft, ChevronRight, Contact, MessageCircle, MessageSquareText, RefreshCw, Star,
} from 'lucide-react';
import { EmptyState } from '../components/ui.jsx';
import { formatInt, formatValue, share } from '../lib/stats.js';
import {
  NPS_GROUP, ONLY, pageCount, PERIODS, scoreTone, viewOf,
} from '../lib/surveys.js';
import { formatMoment, formatVisit } from '../lib/time.js';

const TONE = {
  low: 'bg-status-error-soft text-status-error',
  mid: 'bg-status-done-soft text-ink-soft',
  high: 'bg-status-success-soft text-status-success',
  none: 'bg-status-done-soft text-ink-muted',
};
const avg = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });

// Завантаження з повтором: попередні дані лишаються на екрані, поки йде новий запит
function useLoad(load) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const latest = useRef(0);
  const run = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await load();
      if (mine === latest.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (mine === latest.current) setState((s) => ({ ...s, error, loading: false }));
    }
  }, [load]);
  useEffect(() => { run(); }, [run]);
  return [state, run];
}

// #/surveys — оцінки за 30 днів, #/surveys/7|90|all, #/surveys/feedback — загальні відгуки. Бачать усі працівники, лише читання
export function SurveysScreen({ api, route, navigate, now }) {
  const { tab, period } = viewOf(route);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="tabs" role="tablist" aria-label="Анкети">
        <a className="tab" role="tab" href="#/surveys" aria-selected={tab === 'surveys'}><Star size={16} aria-hidden="true" />Оцінки після візиту</a>
        <a className="tab" role="tab" href="#/surveys/feedback" aria-selected={tab === 'feedback'}><MessageSquareText size={16} aria-hidden="true" />Загальні відгуки</a>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-content gap-4 p-4 max-md:p-3">
          {tab === 'surveys' ? <Ratings api={api} period={period} navigate={navigate} /> : <Feedback api={api} now={now} />}
        </div>
      </div>
    </div>
  );
}

function Failed({ error, onRetry, title }) {
  return (
    <EmptyState icon={AlertTriangle} title={title} action={<button type="button" className="btn-secondary btn-xs" onClick={onRetry}><RefreshCw size={16} aria-hidden="true" />Спробувати ще раз</button>}>
      {error.message}
    </EmptyState>
  );
}

function Pager({ page, total, onPage }) {
  const pages = pageCount(total);
  if (pages < 2) return null;
  return (
    <div className="flex items-center justify-end gap-2 text-small text-ink-soft">
      <button type="button" className="btn-secondary btn-xs" disabled={page === 0} onClick={() => onPage(page - 1)}><ChevronLeft size={16} aria-hidden="true" />Назад</button>
      <span className="tabular-nums">Сторінка {page + 1} з {pages}</span>
      <button type="button" className="btn-secondary btn-xs" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>Далі<ChevronRight size={16} aria-hidden="true" /></button>
    </div>
  );
}

function Fact({ label, value, hint, tone }) {
  return (
    <div className="grid content-start gap-0.5 rounded-card border border-ink-line bg-surface-panel p-4 max-md:p-3">
      <dt className="text-micro font-medium text-ink-muted">{label}</dt>
      <dd className={`text-h3 font-extrabold tabular-nums ${tone || ''}`}>{value}</dd>
      {hint && <dd className="text-micro font-medium text-ink-soft">{hint}</dd>}
    </div>
  );
}

// ── Оцінки після візиту ────────────────────────────────────
function Ratings({ api, period, navigate }) {
  const [doctor, setDoctor] = useState('');
  const [only, setOnly] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [period.days, doctor, only]);
  const load = useCallback(() => api.surveys({ days: period.days, doctor, only, page }), [api, period.days, doctor, only, page]);
  const [{ data, error, loading }, reload] = useLoad(load);

  if (!data) return error ? <Failed error={error} onRetry={reload} title="Не вдалося завантажити анкети" /> : <Skeleton />;
  const s = data.summary;
  const showDoctor = (name) => { setDoctor(name); setOnly(''); };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Період візиту">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" className="filter-chip" aria-pressed={p.key === period.key} onClick={() => navigate(`surveys/${p.key}`)}>{p.label}</button>
          ))}
        </div>
        <select className="select-btn max-md:flex-1" aria-label="Лікар" data-active={Boolean(doctor)} value={doctor} onChange={(e) => showDoctor(e.target.value)}>
          <option value="">Усі лікарі</option>
          {(doctor && !data.doctors.includes(doctor) ? [doctor, ...data.doctors] : data.doctors).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <button type="button" className="btn-ghost btn-xs ml-auto" onClick={reload} disabled={loading} aria-label="Оновити">
          <RefreshCw size={16} aria-hidden="true" className={loading ? 'animate-spin' : ''} /><span className="max-lg:sr-only">Оновити</span>
        </button>
      </div>
      {error && <p className="flex items-center gap-1.5 text-small font-bold text-status-error" role="alert"><AlertTriangle size={16} aria-hidden="true" />Не вдалося оновити: {error.message}. Нижче — попередні дані.</p>}

      <div className={`grid gap-4 transition-opacity duration-base ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Fact label="Заповнено анкет" value={formatInt(s.n)} hint={`з ${formatInt(s.invited)} надісланих · ${share(s.n, s.invited)}`} />
          <Fact label="CSAT — задоволеність" value={formatValue('pct', s.csat)} hint={`частка оцінок 4–5${s.csatAvg !== null ? ` · середня ${avg.format(s.csatAvg)} з 5` : ''}`} />
          <Fact label="NPS — порадять клініку" value={formatValue('score', s.nps)} hint="9–10 мінус 0–6, від −100 до +100" />
          <Fact label="Низькі оцінки" value={formatInt(s.low)} tone={s.low ? 'text-status-error' : ''} hint="CSAT 1–3 або NPS 0–6: варто зв'язатися" />
        </dl>

        {!doctor && data.byDoctor.length > 0 && (
          <section className="grid gap-2">
            <h2 className="text-body-strong">За лікарями</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Лікар</th>
                    <th scope="col" className="!text-right">Анкет</th>
                    <th scope="col" className="!text-right">CSAT</th>
                    <th scope="col" className="!text-right">Середня</th>
                    <th scope="col" className="!text-right">NPS</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byDoctor.map((d) => (
                    <tr key={d.name}>
                      <td>
                        {d.name === '—' ? <span className="text-ink-muted">лікаря не вказано</span>
                          : <button type="button" className="text-left font-bold hover:text-pink-800 hover:underline" onClick={() => showDoctor(d.name)}>{d.name}</button>}
                      </td>
                      <td className="num text-right">{formatInt(d.n)}</td>
                      <td className="num text-right">{formatValue('pct', d.csat)}</td>
                      <td className="num text-right">{d.csatAvg === null ? '—' : avg.format(d.csatAvg)}</td>
                      <td className="num text-right">{formatValue('score', d.nps)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-micro font-medium text-ink-muted">Коли анкет у лікаря менше 10, відсоток легко змінюється від однієї відповіді.</p>
          </section>
        )}

        <section className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-body-strong">{doctor ? `Анкети: ${doctor}` : 'Анкети'}</h2>
            {doctor && <button type="button" className="btn-ghost btn-xs" onClick={() => showDoctor('')}>Усі лікарі</button>}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Які анкети показати">
              {ONLY.map(([value, label]) => (
                <button key={value} type="button" className="filter-chip" aria-pressed={only === value} onClick={() => setOnly(value)}>{label}</button>
              ))}
            </div>
          </div>
          {data.rows.length ? (
            <ul className="grid gap-2">
              {data.rows.map((r) => <SurveyItem key={r.id} r={r} />)}
            </ul>
          ) : (
            <p className="text-small text-ink-muted">
              {only === 'low' ? 'Низьких оцінок за цей період немає.' : only === 'comments' ? 'Коментарів за цей період немає.' : 'За цей період анкет немає. Анкети надходять, коли в боті ввімкнено «⭐ Анкети після прийому».'}
            </p>
          )}
          <Pager page={data.page} total={data.total} onPage={setPage} />
        </section>
        <p className="text-micro font-medium text-ink-muted">Період — за датою візиту, за Києвом. Незавершені анкети не враховуються. Ті самі числа — у боті: «⭐ Відгуки й анкети».</p>
      </div>
    </>
  );
}

function Score({ kind, value, max }) {
  const tone = scoreTone(kind, value);
  return (
    <span className="inline-flex items-baseline gap-1.5 text-small">
      <span className="font-bold text-ink-soft">{kind === 'csat' ? 'CSAT' : 'NPS'}</span>
      <span className={`rounded-md px-1.5 py-0.5 font-extrabold tabular-nums ${TONE[tone]}`}>
        {value === null ? '—' : `${value} / ${max}`}
      </span>
      {kind === 'nps' && value !== null && <span className="text-micro text-ink-muted">{NPS_GROUP[tone]}</span>}
    </span>
  );
}

function SurveyItem({ r }) {
  return (
    <li className={`grid gap-1.5 rounded-thumb border bg-surface-panel px-3 py-2.5 ${r.low ? 'border-status-error-line' : 'border-ink-line'}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-bold tabular-nums">{formatVisit(r.visitAt)}</span>
        <span className="text-small text-ink-soft">{r.doctor || 'лікаря не вказано'}</span>
        {r.low && <span className="status status-error"><AlertTriangle aria-hidden="true" />Низька оцінка</span>}
        <span className="ml-auto flex flex-wrap items-center gap-3">
          <Score kind="csat" value={r.csat} max={5} />
          <Score kind="nps" value={r.nps} max={10} />
        </span>
      </div>
      {r.csatComment && <Quote label="Що вплинуло на оцінку">{r.csatComment}</Quote>}
      {r.npsComment && <Quote label="Чому така готовність порадити">{r.npsComment}</Quote>}
      <div className="flex flex-wrap items-center gap-2 text-small">
        {r.patientId
          ? <a className="inline-flex items-center gap-1 font-bold text-pink-800 hover:underline" href={`#/patients/${encodeURIComponent(r.patientId)}`}><Contact size={16} aria-hidden="true" />{r.patient}</a>
          : <span className="text-ink-muted">картки вже немає в ClinicCards</span>}
        {r.dialogId && <a className="inline-flex items-center gap-1 font-bold text-pink-800 hover:underline" href={`#/dialogs/${r.dialogId}`}><MessageCircle size={16} aria-hidden="true" />Розмова</a>}
      </div>
    </li>
  );
}

function Quote({ label, children }) {
  return (
    <figure className="grid gap-0.5 rounded-thumb bg-surface-app px-3 py-2">
      <figcaption className="text-micro text-ink-muted">{label}</figcaption>
      <blockquote className="whitespace-pre-wrap break-words text-row">{children}</blockquote>
    </figure>
  );
}

// ── Загальні відгуки ───────────────────────────────────────
function Feedback({ api, now }) {
  const [page, setPage] = useState(0);
  const load = useCallback(() => api.feedback(page), [api, page]);
  const [{ data, error, loading }, reload] = useLoad(load);

  if (!data) return error ? <Failed error={error} onRetry={reload} title="Не вдалося завантажити відгуки" /> : <Skeleton />;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto max-w-[60ch] text-small text-ink-soft">Відгуки, які люди залишили в боті через «Залишити відгук» у меню, не прив&apos;язані до візиту. Нові зверху.</p>
        <button type="button" className="btn-ghost btn-xs" onClick={reload} disabled={loading} aria-label="Оновити">
          <RefreshCw size={16} aria-hidden="true" className={loading ? 'animate-spin' : ''} /><span className="max-lg:sr-only">Оновити</span>
        </button>
      </div>
      {error && <p className="flex items-center gap-1.5 text-small font-bold text-status-error" role="alert"><AlertTriangle size={16} aria-hidden="true" />Не вдалося оновити: {error.message}</p>}
      {data.rows.length === 0 ? <EmptyState icon={MessageSquareText} title="Відгуків ще немає">Щойно хтось залишить відгук у боті, він з&apos;явиться тут.</EmptyState> : (
        <ul className={`grid gap-2 transition-opacity duration-base ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          {data.rows.map((f) => (
            <li key={f.id} className="grid gap-1.5 rounded-thumb border border-ink-line bg-surface-panel px-3 py-2.5">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-bold">{f.name}</span>
                {f.username && <span className="text-small text-ink-muted">{f.username}</span>}
                <time className="ml-auto text-small text-ink-muted">{formatMoment(f.at, now)}</time>
              </div>
              <p className="whitespace-pre-wrap break-words text-row">{f.text}</p>
              {(f.patients.length > 0 || f.dialogId) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small">
                  {f.patients.map((p) => (
                    <a key={p.id} className="inline-flex items-center gap-1 font-bold text-pink-800 hover:underline" href={`#/patients/${encodeURIComponent(p.id)}`}><Contact size={16} aria-hidden="true" />{p.name}</a>
                  ))}
                  {f.dialogId && <a className="inline-flex items-center gap-1 font-bold text-pink-800 hover:underline" href={`#/dialogs/${f.dialogId}`}><MessageCircle size={16} aria-hidden="true" />Розмова</a>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <Pager page={data.page} total={data.total} onPage={setPage} />
    </>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-3" aria-busy="true" aria-label="Завантажуємо">
      <div className="h-control w-2/3 animate-pulse rounded-full bg-surface-skeleton" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-card bg-surface-skeleton" />)}</div>
      {[0, 1, 2].map((i) => <div key={i} className="h-20 animate-pulse rounded-thumb bg-surface-skeleton" />)}
    </div>
  );
}
