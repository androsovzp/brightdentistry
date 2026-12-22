import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, Check, ChevronLeft, ChevronRight, Clock, Copy, Info, Phone, RefreshCw, Search, ShoppingBag, X,
} from 'lucide-react';
import { EmptyState } from '../components/ui.jsx';
import { plural } from '../lib/plural.js';
import {
  DELIVERY, DELIVERY_LABEL, money, pageCount, PAYMENT_LABEL, PERIODS, place, TELEGRAM, viewOf,
} from '../lib/orders.js';
import { formatTime, formatVisit } from '../lib/time.js';

const TG_ICON = { sent: Check, retrying: Clock, failed: X };
const tel = (raw) => `tel:+${String(raw).replace(/\D/g, '').replace(/^0/, '380')}`;
const longFmt = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kiev', day: 'numeric', month: 'long', year: 'numeric' });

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

function Failed({ error, onRetry, title }) {
  return (
    <EmptyState icon={AlertTriangle} title={title} action={<button type="button" className="btn-secondary btn-xs" onClick={onRetry}><RefreshCw size={16} aria-hidden="true" />Спробувати ще раз</button>}>
      {error.message}
    </EmptyState>
  );
}

function TelegramMark({ state, short }) {
  const [label, tone] = TELEGRAM[state];
  const Icon = TG_ICON[state];
  if (short && state === 'sent') {
    return <span className="inline-grid h-6 w-6 place-items-center rounded-full bg-status-success-soft text-status-success" title={label}><Icon size={14} aria-hidden="true" /><span className="sr-only">{label}</span></span>;
  }
  return <span className={`status status-${tone}`}><Icon aria-hidden="true" />{label}</span>;
}

// #/orders — 7 днів, #/orders/30|all, #/orders/7/123 — деталі. Бачать усі працівники, лише перегляд.
export function OrdersScreen({ api, route, navigate, notify, narrow }) {
  const { period, id } = viewOf(route);
  const [text, setText] = useState('');
  const [filter, setFilter] = useState({ q: '', delivery: '', page: 0 });
  useEffect(() => {
    const t = setTimeout(() => { if (text.trim() !== filter.q) setFilter((f) => ({ ...f, q: text.trim(), page: 0 })); }, 350);
    return () => clearTimeout(t);
  }, [text, filter.q]);
  useEffect(() => { setFilter((f) => (f.page ? { ...f, page: 0 } : f)); }, [period.key]);
  const load = useCallback(() => api.orders({ days: period.days, ...filter }), [api, period.days, filter]);
  const [{ data, error, loading }, reload] = useLoad(load);
  const open = (orderId) => navigate(`orders/${period.key}${orderId ? `/${orderId}` : ''}`);

  const copy = async (phone) => {
    try {
      await navigator.clipboard.writeText(phone);
      notify({ text: `Номер ${phone} скопійовано` });
    } catch { notify({ text: 'Браузер не дає копіювати: виділіть номер вручну' }); }
  };

  if (narrow && id) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-surface-panel">
        <div className="flex items-center gap-2 border-b border-ink-line px-2 py-1.5">
          <button type="button" className="btn-ghost btn-xs" onClick={() => open(null)}><ChevronLeft size={16} aria-hidden="true" />До списку</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3"><Detail key={id} api={api} id={id} copy={copy} /></div>
      </div>
    );
  }

  const bar = (
    <div className="calls-bar">
      <label className="relative w-60 max-md:w-full">
        <span className="sr-only">Пошук замовлення</span>
        <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
        <input type="search" className="field h-control pl-9 text-sm" placeholder="BD-…, ім'я або телефон" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Період">
        {PERIODS.map((p) => (
          <button key={p.key} type="button" className="filter-chip" aria-pressed={p.key === period.key} onClick={() => navigate(`orders/${p.key}`)}>{p.label}</button>
        ))}
      </div>
      <select className="select-btn" aria-label="Спосіб отримання" data-active={Boolean(filter.delivery)} value={filter.delivery} onChange={(e) => setFilter((f) => ({ ...f, delivery: e.target.value, page: 0 }))}>
        {DELIVERY.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {data && data.total > 0 && <span className="ml-auto text-small text-ink-soft max-md:ml-0">{plural(data.total, 'замовлення', 'замовлення', 'замовлень')} на {money(data.sum)}</span>}
    </div>
  );

  let body;
  if (!data) {
    body = error ? <Failed error={error} onRetry={reload} title="Не вдалося завантажити замовлення" /> : <Skeleton />;
  } else if (data.ever === 0) {
    body = (
      <EmptyState icon={ShoppingBag} title="Замовлень у панелі ще немає">
        Зараз магазин надсилає замовлення старим ботом напряму в групу замовлень. Щойно магазин переведуть на нового бота, нові замовлення з’являтимуться тут одразу після оформлення.
      </EmptyState>
    );
  } else if (data.rows.length === 0) {
    body = (
      <EmptyState icon={ShoppingBag} title={filter.q || filter.delivery ? 'Нічого не знайдено' : `За ${period.days ? `${period.days} днів` : 'увесь час'} замовлень немає`}>
        {filter.q || filter.delivery ? 'Спробуйте інший запит або приберіть фільтр.' : 'Нові замовлення з магазину з’являються тут одразу після оформлення.'}
      </EmptyState>
    );
  } else {
    body = (
      <div className={`grid gap-3 transition-opacity duration-base ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
        {narrow ? (
          <ul className="grid gap-px overflow-hidden rounded-thumb border border-ink-line bg-ink-line">
            {data.rows.map((o) => (
              <li key={o.id}>
                <a href={`#/orders/${period.key}/${o.id}`} className="grid gap-0.5 bg-surface-panel px-3 py-2.5 hover:bg-surface-hover">
                  <span className="flex items-center gap-2"><b className="num">{o.number}</b><span className="text-ink-muted">·</span><b className="num">{money(o.total)}</b><ChevronRight size={16} className="ml-auto text-ink-muted" aria-hidden="true" /></span>
                  <span className="text-small text-ink-soft">{formatVisit(o.at)} · {o.name}</span>
                  <span className="flex flex-wrap items-center gap-1.5 text-micro text-ink-muted">{DELIVERY_LABEL[o.delivery]} · {PAYMENT_LABEL[o.payment]}{o.telegram !== 'sent' && <TelegramMark state={o.telegram} />}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col" aria-sort="descending">Замовлення</th><th scope="col">Покупець</th><th scope="col" className="!text-right">Сума</th>
                  <th scope="col">Отримання й оплата</th><th scope="col">Telegram</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((o) => (
                  <tr key={o.id} aria-selected={o.id === id} className="cursor-pointer" onClick={(e) => { if (!e.target.closest('a,button')) open(o.id); }}>
                    <td className="whitespace-nowrap"><a className="block font-bold tabular-nums hover:text-pink-800 hover:underline" href={`#/orders/${period.key}/${o.id}`}>{o.number}</a><span className="text-micro text-ink-muted tabular-nums">{formatVisit(o.at)}</span></td>
                    <td>
                      <span className="block font-bold">{o.name}</span>
                      <button type="button" className="phone-link -ml-1 text-small font-medium" title="Скопіювати номер" onClick={() => copy(o.phone)}>{o.phone}<Copy size={14} aria-hidden="true" /><span className="sr-only">Скопіювати</span></button>
                    </td>
                    <td className="num text-right font-bold">{money(o.total)}</td>
                    <td>{DELIVERY_LABEL[o.delivery]}<span className="block text-micro text-ink-muted">{PAYMENT_LABEL[o.payment]}</span></td>
                    <td><TelegramMark state={o.telegram} short /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={data.page} total={data.total} onPage={(page) => setFilter((f) => ({ ...f, page }))} />
      </div>
    );
  }

  const list = (
    <div className="min-h-0 overflow-y-auto">
      <div className="grid gap-3 p-4 max-md:p-3">{body}</div>
    </div>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {bar}
      {narrow ? list : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_theme(spacing.aside-wide)] grid-rows-[minmax(0,1fr)]">
          {list}
          <aside aria-label="Деталі замовлення" className="min-h-0 overflow-y-auto border-l border-ink-line bg-surface-panel p-4">
            {id ? <Detail key={id} api={api} id={id} copy={copy} onClose={() => open(null)} />
              : <EmptyState icon={ShoppingBag} title="Оберіть замовлення">Тут будуть товари, адреса доставки й коментар покупця.</EmptyState>}
          </aside>
        </div>
      )}
    </div>
  );
}

function Pager({ page, total, onPage }) {
  const pages = pageCount(total);
  if (pages < 2) return null;
  return (
    <div className="flex items-center justify-end gap-2 text-small text-ink-soft">
      <button type="button" className="btn-secondary btn-xs" disabled={page === 0} onClick={() => onPage(page - 1)}><ChevronLeft size={16} aria-hidden="true" />Новіші</button>
      <span className="tabular-nums">Сторінка {page + 1} з {pages}</span>
      <button type="button" className="btn-secondary btn-xs" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>Старіші<ChevronRight size={16} aria-hidden="true" /></button>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-1.5" aria-busy="true" aria-label="Завантажуємо">
      {Array.from({ length: 8 }, (_, i) => <div key={i} className="h-11 animate-pulse rounded-thumb bg-surface-skeleton" />)}
    </div>
  );
}

// ── Деталі замовлення ──────────────────────────────────────
function Detail({ api, id, copy, onClose }) {
  const load = useCallback(() => api.order(id), [api, id]);
  const [{ data: o, error }, reload] = useLoad(load);
  if (!o) return error ? <Failed error={error} onRetry={reload} title="Не вдалося відкрити замовлення" /> : <Skeleton />;
  return (
    <div className="grid content-start gap-4">
      <header className="flex items-start gap-2">
        <div className="mr-auto grid">
          <h2 className="text-h3 font-extrabold tabular-nums">{o.number}</h2>
          <span className="text-small text-ink-soft">{longFmt.format(o.at)}, {formatTime(o.at)}</span>
        </div>
        {onClose && <button type="button" className="btn-ghost btn-xs btn-square" aria-label="Закрити" title="Закрити" onClick={onClose}><X size={16} aria-hidden="true" /></button>}
      </header>
      <dl className="kv">
        <dt>Покупець</dt><dd>{o.name}</dd>
        <dt>Телефон</dt>
        <dd className="flex flex-wrap gap-1">
          <a className="phone-link -ml-1" href={tel(o.phone)}>{o.phone}<Phone size={14} aria-hidden="true" /><span className="sr-only">Подзвонити</span></a>
          <button type="button" className="phone-link" title="Скопіювати номер" onClick={() => copy(o.phone)}><Copy size={14} aria-hidden="true" /><span className="sr-only">Скопіювати</span></button>
        </dd>
        <dt>Отримання</dt><dd>{place(o)}</dd>
        <dt>Оплата</dt><dd>{o.payment === 'prepayment' ? 'Передплата на картку' : 'У клініці при отриманні'}</dd>
        <dt>Telegram</dt>
        <dd className="grid justify-items-start gap-0.5">
          <TelegramMark state={o.telegram} />
          {o.notifiedAt && <span className="text-micro font-medium text-ink-muted">{formatVisit(o.notifiedAt)}</span>}
          {o.telegram === 'failed' && <span className="text-micro font-medium text-ink-muted">Бот пробував 3 дні. Передайте замовлення колегам вручну.</span>}
        </dd>
      </dl>
      <section className="grid gap-1.5" aria-label="Товари">
        <h3 className="text-small font-extrabold text-ink-soft">Товари</h3>
        <div className="table-wrap">
          <table className="data-table text-small">
            <tbody>
              {o.lines.map((l) => (
                <tr key={l.code}>
                  <td>{l.title}<span className="block text-micro text-ink-muted tabular-nums">{l.quantity} × {money(l.price)}</span></td>
                  <td className="num text-right font-bold">{money(l.price * l.quantity)}</td>
                </tr>
              ))}
              <tr><td className="font-extrabold">Разом</td><td className="num text-right font-extrabold">{money(o.total)}</td></tr>
            </tbody>
          </table>
        </div>
      </section>
      {o.notes && (
        <section className="grid gap-1">
          <h3 className="text-small font-extrabold text-ink-soft">Коментар покупця</h3>
          <p className="whitespace-pre-wrap break-words text-row">{o.notes}</p>
        </section>
      )}
      <p className="flex gap-1.5 text-micro font-medium text-ink-muted"><Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />Статусів замовлення поки немає: їх ще треба погодити з клінікою.</p>
    </div>
  );
}
