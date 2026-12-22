import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, LogOut, RefreshCw } from 'lucide-react';
import { Confirm, EmptyState } from '../components/ui.jsx';
import {
  describe, KINDS, pageCount, PERIODS, periodOf, stamp, subject,
} from '../lib/audit.js';

const ROLE = { admin: 'адміністратор', head: 'головний адміністратор' };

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

// #/audit — 7 днів, #/audit/1|30|90. Лише для головного адміністратора
export function AuditScreen({ api, route, navigate, notify, now }) {
  const period = periodOf(route[1]);
  const [staff, setStaff] = useState(null);
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(0);
  const [ending, setEnding] = useState(null);
  useEffect(() => setPage(0), [period.days, staff, kind]);
  const load = useCallback(() => api.audit({ days: period.days, staff, kind, page }), [api, period.days, staff, kind, page]);
  const [{ data, error, loading }, reload] = useLoad(load);

  const end = async (s) => {
    try {
      await api.endSession(s.id);
      notify({ text: `Сеанс завершено: ${s.name} побачить екран входу протягом хвилини` });
    } catch (e) {
      notify({ text: `Не вдалося: ${e.message}` });
    }
    reload();
  };

  if (!data) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-content gap-4 p-4 max-md:p-3">
          {error ? (
            <EmptyState icon={AlertTriangle} title="Не вдалося завантажити журнал" action={<button type="button" className="btn-secondary btn-xs" onClick={reload}><RefreshCw size={16} aria-hidden="true" />Спробувати ще раз</button>}>
              {error.message}
            </EmptyState>
          ) : <Skeleton />}
        </div>
      </div>
    );
  }
  const pages = pageCount(data.total);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-content gap-4 p-4 max-md:p-3">
        <section className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-body-strong">Зараз у панелі</h2>
            <button type="button" className="btn-ghost btn-xs" onClick={reload} disabled={loading} aria-label="Оновити">
              <RefreshCw size={16} aria-hidden="true" className={loading ? 'animate-spin' : ''} /><span className="max-lg:sr-only">Оновити</span>
            </button>
          </div>
          {error && <p className="flex items-center gap-1.5 text-small font-bold text-status-error" role="alert"><AlertTriangle size={16} aria-hidden="true" />Не вдалося оновити: {error.message}. Нижче — попередні дані.</p>}
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Працівник</th>
                  <th scope="col">Пристрій</th>
                  <th scope="col">Вхід</th>
                  <th scope="col">Остання дія</th>
                  <th scope="col">Діє до</th>
                  <th scope="col"><span className="sr-only">Дії</span></th>
                </tr>
              </thead>
              <tbody>
                {data.sessions.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <span className="font-bold">{s.name}</span>{s.mine && <span className="ml-1.5 text-micro text-ink-muted">це ви</span>}
                      <span className="block text-micro text-ink-muted">{s.disabled ? 'доступ вимкнено в боті' : ROLE[s.role]}</span>
                    </td>
                    <td>{s.device}</td>
                    <td className="num">{stamp(s.createdAt, now)}</td>
                    <td className="num">{s.lastSeenAt ? stamp(s.lastSeenAt, now) : '—'}</td>
                    <td className="num">{stamp(s.expiresAt, now)}</td>
                    <td className="text-right">
                      {!s.mine && (
                        <button type="button" className="btn-danger btn-xs" onClick={() => setEnding(s)}>
                          <LogOut size={16} aria-hidden="true" />Завершити
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-micro font-medium text-ink-muted">Сеанс діє 12 годин від входу. «Остання дія» оновлюється раз на 5 хвилин. Щоб закрити доступ назавжди, вимкніть працівника в боті: «⚙️ Налаштування → 👥 Працівники».</p>
        </section>

        <section className="grid gap-2">
          <h2 className="text-body-strong">Журнал</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Період">
              {PERIODS.map((p) => (
                <button key={p.key} type="button" className="filter-chip" aria-pressed={p.key === period.key} onClick={() => navigate(`audit/${p.key}`)}>{p.label}</button>
              ))}
            </div>
            <select className="select-btn max-md:flex-1" aria-label="Працівник" data-active={Boolean(staff)} value={staff ?? ''} onChange={(e) => setStaff(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Усі працівники</option>
              {data.staff.map((s) => <option key={s.id} value={s.id}>{s.name}{s.active ? '' : ' (доступ вимкнено)'}</option>)}
            </select>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Які записи показати">
              {KINDS.map(([value, label]) => (
                <button key={value} type="button" className="filter-chip" aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</button>
              ))}
            </div>
          </div>
          <div className={`transition-opacity duration-base ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
            {data.rows.length ? (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th scope="col">Коли</th><th scope="col">Працівник</th><th scope="col">Що</th></tr></thead>
                  <tbody>
                    {data.rows.map((r) => {
                      const who = subject(r);
                      return (
                        <tr key={r.id}>
                          <td className="num">{stamp(r.at, now)}</td>
                          <td className="font-bold">{r.staff}</td>
                          <td>
                            {describe(r)}
                            {who && (who.kind === 'card'
                              ? <> · <a className="font-bold text-pink-800 hover:underline" href={`#/patients/${encodeURIComponent(who.id)}`}>{who.name}</a></>
                              : <span className="text-ink-muted"> · {who.name}</span>)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : <p className="text-small text-ink-muted">За цей період записів немає.</p>}
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-end gap-2 text-small text-ink-soft">
              <button type="button" className="btn-secondary btn-xs" disabled={data.page === 0} onClick={() => setPage(data.page - 1)}><ChevronLeft size={16} aria-hidden="true" />Новіші</button>
              <span className="tabular-nums">Сторінка {data.page + 1} з {pages}</span>
              <button type="button" className="btn-secondary btn-xs" disabled={data.page + 1 >= pages} onClick={() => setPage(data.page + 1)}>Старіші<ChevronRight size={16} aria-hidden="true" /></button>
            </div>
          )}
          <p className="text-micro font-medium text-ink-muted">Лише вебпанель: дії в боті сюди не потрапляють. Без змісту — видно, хто й коли відкрив картку чи додав нотатку, але не що в ній написано. Перегляди розділів зберігаються 400 днів, решта записів — без обмеження.</p>
        </section>
      </div>
      {ending && (
        <Confirm title="Завершити сеанс?" action="Завершити" danger onClose={() => setEnding(null)} onConfirm={() => end(ending)}>
          {ending.name} ({ending.device}) вийде з панелі протягом хвилини. Увійти знову можна через бота — щоб закрити доступ назавжди, вимкніть працівника в боті.
        </Confirm>
      )}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-3" aria-busy="true" aria-label="Завантажуємо">
      <div className="h-control w-1/3 animate-pulse rounded-full bg-surface-skeleton" />
      {[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-12 animate-pulse rounded-thumb bg-surface-skeleton" />)}
    </div>
  );
}
