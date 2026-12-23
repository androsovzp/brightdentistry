import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, CalendarRange, Download, Info, Minus, RefreshCw, Table2,
} from 'lucide-react';
import { EmptyState } from '../components/ui.jsx';
import { dayKey } from '../lib/time.js';
import {
  ANSWERS, bucketLabel, CATEGORY, DELIVERY, delta, formatDuration, formatHours, formatInt, formatValue, KPIS, longDay, PAYMENT,
  PRESETS, presetOf, presetRange, rangeError, rangeLabel, share, spanDays, toCsv, valueParts, VIA,
} from '../lib/stats.js';
import { ColumnChart, RankBars } from './charts.jsx';

const TREND = [
  { key: 'newUsers', label: 'Нові люди' },
  { key: 'activeUsers', label: 'Активні в боті', events: true },
  { key: 'dialogs', label: 'Звернення' },
  { key: 'bookings', label: 'Запити на запис', events: true },
];

// #/stats — останні 30 днів, #/stats/2026-11-01/2026-11-30 — свій період (посиланням можна поділитися з колегою)
export function StatsScreen({ api, route, navigate, notify, now }) {
  const today = dayKey(now);
  const asked = [route[1], route[2]];
  const valid = !rangeError(asked[0], asked[1], today);
  const { from, to } = valid ? { from: asked[0], to: asked[1] } : presetRange(30, today);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);

  const load = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const next = await api.stats(from, to);
      if (mine !== latest.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (mine !== latest.current) return;
      setError(e);
    }
    setLoading(false);
  }, [api, from, to]);
  useEffect(() => { load(); }, [load]);

  const pick = (f, t) => navigate(`stats/${f}/${t}`);

  if (!data) {
    return error ? (
      <EmptyState icon={AlertTriangle} title="Не вдалося завантажити статистику" action={<button type="button" className="btn-secondary btn-xs" onClick={load}><RefreshCw size={16} aria-hidden="true" />Спробувати ще раз</button>}>
        {error.message}
      </EmptyState>
    ) : <Skeleton />;
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-content gap-4 p-4 max-md:p-3">
        <Filters from={from} to={to} today={today} data={data} loading={loading} onPick={pick} onRefresh={load} notify={notify} />
        {error && <p className="flex items-center gap-1.5 text-small font-bold text-status-error" role="alert"><AlertTriangle size={16} aria-hidden="true" />Не вдалося оновити: {error.message}. Нижче — попередні числа.</p>}
        {/* Поки вантажиться новий період, лишаємо попередні числа, але блідими */}
        <div className={`grid gap-4 transition-opacity duration-base ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <EventsNote data={data} />
          <Kpis data={data} />
          <Trend data={data} />
          {/* Дві незалежні колонки: короткі картки не лишають дір під собою */}
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <div className="grid gap-4"><Acquisition data={data} /><Visits data={data} /><Cancels data={data} /></div>
            <div className="grid gap-4"><Bot data={data} /><Quality data={data} /><Support data={data} /><Shop data={data} /></div>
          </div>
          <Team data={data} />
        </div>
      </div>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="mx-auto grid w-full max-w-content gap-4 p-4" aria-busy="true" aria-label="Завантажуємо статистику">
      <div className="h-control w-2/3 animate-pulse rounded-full bg-surface-skeleton" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-28 animate-pulse rounded-card bg-surface-skeleton" />)}
      </div>
      <div className="h-72 animate-pulse rounded-card bg-surface-skeleton" />
    </div>
  );
}

// ── Період ─────────────────────────────────────────────────
function Filters({ from, to, today, data, loading, onPick, onRefresh, notify }) {
  const preset = presetOf(from, to, today);
  const [custom, setCustom] = useState(!preset);
  const [draft, setDraft] = useState({ from, to });
  useEffect(() => { setDraft({ from, to }); }, [from, to]);
  const problem = rangeError(draft.from, draft.to, today);

  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(data)], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `statystyka-${data.from}-${data.to}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify({ text: 'Файл CSV завантажено' });
  };

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Період">
          {PRESETS.map((p) => (
            <button
              key={p.id} type="button" className="filter-chip" aria-pressed={!custom && preset === p.id}
              onClick={() => { setCustom(false); const r = presetRange(p.days, today); onPick(r.from, r.to); }}
            >{p.label}</button>
          ))}
          <button type="button" className="filter-chip" aria-pressed={custom || !preset} onClick={() => setCustom(true)}>
            <CalendarRange size={16} aria-hidden="true" />Свої дати
          </button>
        </div>
        <span className="ml-auto flex items-center gap-1.5">
          <button type="button" className="btn-ghost btn-xs" onClick={onRefresh} disabled={loading} aria-label="Оновити числа">
            <RefreshCw size={16} aria-hidden="true" className={loading ? 'animate-spin' : ''} /><span className="max-lg:sr-only">Оновити</span>
          </button>
          <button type="button" className="btn-secondary btn-xs" onClick={download}>
            <Download size={16} aria-hidden="true" />CSV
          </button>
        </span>
      </div>
      {(custom || !preset) && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!problem) onPick(draft.from, draft.to); }}>
          <label className="grid gap-1 text-micro text-ink-soft">Від
            <input type="date" className="select-btn" value={draft.from} max={today} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} />
          </label>
          <label className="grid gap-1 text-micro text-ink-soft">До
            <input type="date" className="select-btn" value={draft.to} max={today} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} />
          </label>
          <button type="submit" className="btn-primary btn-xs" disabled={Boolean(problem) || (draft.from === from && draft.to === to)}>Показати</button>
          {problem && <span className="text-small font-bold text-status-error">{problem}</span>}
        </form>
      )}
      <p className="text-small text-ink-soft">
        <span className="font-bold text-ink">{rangeLabel(from, to)}</span> · {spanDays(from, to)} дн. · порівнюємо з {rangeLabel(data.prevFrom, data.prevTo)}
      </p>
    </div>
  );
}

// Журнал дій ведемо з 22.12.2026: що раніше — нулі, і це треба сказати прямо
function EventsNote({ data }) {
  if (data.eventsSince && data.prevFrom >= data.eventsSince) return null;
  return (
    <p className="flex items-start gap-2 rounded-thumb border border-status-attention-line bg-status-attention-soft px-3 py-2 text-small text-status-attention-ink">
      <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span>
        {data.eventsSince
          ? <>Дії в боті й панелі (активні люди, запити на запис, кнопки меню, дзвінки й завдання з панелі) рахуємо з <b>{longDay(data.eventsSince)}</b>. За дні до того ці числа нульові, тож і порівняння з попереднім періодом для них неточне.</>
          : <>Жодної дії в боті чи панелі ще не записано: активні люди, запити на запис, кнопки меню й дзвінки з панелі поки нульові.</>}
      </span>
    </p>
  );
}

// ── Головні числа ──────────────────────────────────────────
const ARROW = { up: ArrowUpRight, down: ArrowDownRight, flat: Minus };

function Kpis({ data }) {
  return (
    <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {KPIS.map((k) => {
        const v = data.kpis[k.key];
        const d = delta(k, v);
        const Arrow = d && ARROW[d.dir];
        const tone = !d || d.good === null ? 'text-ink-soft' : d.good ? 'text-status-success' : 'text-status-error';
        return (
          <li key={k.key} className="grid content-start gap-1 rounded-card border border-ink-line bg-surface-panel p-3">
            <span className="text-small font-bold text-ink-soft">{k.label}</span>
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-kpi-sm md:text-kpi">
              {valueParts(k.kind, v.value).map(([num, unit]) => (
                <span key={`${num}${unit}`} className="whitespace-nowrap">{num}{unit && <span className="ml-1 text-h3">{unit}</span>}</span>
              ))}
            </span>
            {d ? (
              <span className={`flex items-center gap-1 text-micro ${tone}`}>
                <Arrow size={14} aria-hidden="true" />
                <span>{d.text}{d.good !== null && <span className="sr-only">{d.good ? ', краще' : ', гірше'}</span>}</span>
                <span className="font-medium text-ink-muted">· було {formatValue(k.kind, v.prev)}</span>
              </span>
            ) : <span className="text-micro font-medium text-ink-muted">немає з чим порівняти</span>}
            <span className="text-micro font-medium text-ink-muted">{k.hint}</span>
          </li>
        );
      })}
    </ul>
  );
}

// ── Картка розділу ─────────────────────────────────────────
function Card({ title, children, aside }) {
  return (
    <section className="grid content-start gap-3 rounded-card border border-ink-line bg-surface-panel p-4 max-md:p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-body-strong">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

// Кілька чисел рядком: підпис, число, пояснення
function Facts({ items }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      {items.map(([label, value, sub]) => (
        <div key={label} className="grid content-start gap-0.5">
          <dt className="text-micro font-medium text-ink-muted">{label}</dt>
          <dd className="text-h3 font-extrabold">{value}</dd>
          {sub && <dd className="text-micro font-medium text-ink-soft">{sub}</dd>}
        </div>
      ))}
    </dl>
  );
}

function Table({ head, rows, empty = 'Даних немає' }) {
  if (!rows.length) return <p className="text-small text-ink-muted">{empty}</p>;
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr>{head.map((h, i) => <th key={h} scope="col" className={i ? 'text-right' : ''}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]}>{r.slice(1).map((c, i) => <td key={i} className={i ? 'num text-right' : ''}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const sub = (text) => <span className="ml-1 text-micro font-medium text-ink-muted">{text}</span>;

// ── Динаміка ───────────────────────────────────────────────
function Trend({ data }) {
  const [metric, setMetric] = useState('newUsers');
  const [table, setTable] = useState(false);
  const m = TREND.find((t) => t.key === metric);
  const total = data.trend.reduce((a, r) => a + (r[metric] || 0), 0);
  return (
    <Card
      title={`Динаміка ${data.bucket === 'week' ? 'по тижнях' : 'по днях'}`}
      aside={(
        <button type="button" className="btn-ghost btn-xs" onClick={() => setTable((t) => !t)}>
          {table ? <BarChart3 size={16} aria-hidden="true" /> : <Table2 size={16} aria-hidden="true" />}{table ? 'Графік' : 'Таблиця'}
        </button>
      )}
    >
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Що показати">
        {TREND.map((t) => (
          <button key={t.key} type="button" className="filter-chip" aria-pressed={metric === t.key} onClick={() => setMetric(t.key)}>{t.label}</button>
        ))}
      </div>
      <p className="text-small text-ink-soft">
        {m.key === 'activeUsers'
          ? `Різні люди за ${data.bucket === 'week' ? 'тиждень' : 'день'}; одна людина в різні ${data.bucket === 'week' ? 'тижні' : 'дні'} рахується щоразу.`
          : <>Разом за період: <b className="text-ink">{formatInt(total)}</b></>}
      </p>
      {table ? (
        <div className="max-h-80 overflow-auto">
          <Table
            head={[data.bucket === 'week' ? 'Тиждень з' : 'День', ...TREND.map((t) => t.label)]}
            rows={data.trend.map((r) => [r.d, bucketLabel(r.d, 'day'), ...TREND.map((t) => formatInt(r[t.key] || 0))])}
          />
        </div>
      ) : <ColumnChart rows={data.trend} field={metric} label={m.label} bucket={data.bucket} />}
    </Card>
  );
}

// ── Розділи ────────────────────────────────────────────────
function Acquisition({ data }) {
  const { sources, blocked } = data.acquisition;
  return (
    <Card title="Звідки приходять">
      <Table
        head={['Джерело', 'Нові', "Прив'язали бота", 'Запит на запис']}
        empty="За цей період нових людей у боті немає"
        rows={sources.map((s) => [s.label, <span key="l" className="grid"><span>{s.label}</span>{CATEGORY[s.category] && <span className="text-micro font-medium text-ink-muted">{CATEGORY[s.category]}</span>}</span>,
          formatInt(s.new), <>{formatInt(s.linked)}{sub(share(s.linked, s.new))}</>, <>{formatInt(s.booked)}{sub(share(s.booked, s.new))}</>])}
      />
      <p className="text-small text-ink-soft">Заблокували бота за період: <b className="text-ink">{formatInt(blocked)}</b></p>
    </Card>
  );
}

function Bot({ data }) {
  const { menu, bookingDoctors, bookingVia, visitPatients, linkedPatients } = data.bot;
  const via = Object.entries(bookingVia);
  return (
    <Card title="Що роблять у боті">
      <h3 className="text-small font-bold text-ink-soft">Кнопки головного меню</h3>
      <RankBars rows={menu} empty="Натискань меню за період немає" />
      <p className="text-micro font-medium text-ink-muted">«Ціни» й «Магазин» — посилання: Telegram не повідомляє боту, що їх натиснули.</p>
      <h3 className="text-small font-bold text-ink-soft">Запити на запис</h3>
      <RankBars rows={bookingDoctors} empty="Запитів на запис за період немає" />
      {via.length > 0 && (
        <p className="text-small text-ink-soft">Як продовжити: {via.map(([k, n], i) => <span key={k}>{i ? ' · ' : ''}{VIA[k] || k} <b className="text-ink">{formatInt(n)}</b></span>)}</p>
      )}
      <p className="text-small text-ink-soft">
        Пацієнтів із візитом за період: <b className="text-ink">{formatInt(visitPatients)}</b>, з них прив&apos;язали бота <b className="text-ink">{formatInt(linkedPatients)}</b> ({share(linkedPatients, visitPatients)})
      </p>
    </Card>
  );
}

function Visits({ data }) {
  const v = data.visits;
  const answers = Object.entries(v.answers).map(([k, n]) => ({ label: ANSWERS[k] || k, n }));
  const rate = (g) => (g.visits ? (100 * g.missed) / g.visits : 0);
  const noShow = [
    { label: 'З ботом', n: rate(v.noShow.withBot), g: v.noShow.withBot },
    { label: 'Без бота', n: rate(v.noShow.withoutBot), g: v.noShow.withoutBot },
  ];
  return (
    <Card title="Нагадування й візити">
      <Facts items={[
        ['Нагадування дійшли', formatInt(v.reminded), 'візитам'],
        ['Без відповіді', formatInt(v.noAnswer), share(v.noAnswer, v.reminded)],
        ['Відповідали за', formatHours(v.responseHours), 'медіана'],
      ]}
      />
      <h3 className="text-small font-bold text-ink-soft">Відповіді на нагадування</h3>
      <RankBars rows={answers} note={(r) => share(r.n, v.reminded)} empty="Відповідей за період немає" />
      <h3 className="text-small font-bold text-ink-soft">Неявки</h3>
      <RankBars
        rows={noShow} format={(n) => `${n.toLocaleString('uk-UA', { maximumFractionDigits: 1 })}%`}
        note={(r) => `${r.g.missed} з ${r.g.visits}`} empty="Завершених візитів за період немає"
      />
      <p className="text-small text-ink-soft">
        Дзвінки з панелі: <b className="text-ink">{formatInt(v.calls.marks)}</b> відміток по {formatInt(v.calls.visits)} візитах, недозвонів <b className="text-ink">{formatInt(v.calls.missed)}</b>
      </p>
    </Card>
  );
}

function Cancels({ data }) {
  const c = data.cancels;
  if (!c) return null; // панель уже оновилася, а сервер ще ні
  return (
    <Card title="Скасування й перенесення">
      <Facts items={[
        ['Скасовано', formatInt(c.cancelled), `${share(c.cancelled, c.visits)} візитів у розкладі`],
        ['Перенесено', formatInt(c.moved), `${share(c.moved, c.visits)} візитів у розкладі`],
        ['Причину вказано', share(c.withReason, c.cancelled), `для ${formatInt(c.withReason)} з ${formatInt(c.cancelled)} скасованих`],
      ]}
      />
      <h3 className="text-small font-bold text-ink-soft">Причини скасувань</h3>
      <RankBars rows={c.reasons} note={(r) => share(r.n, c.withReason)} empty="Причин за період ще не вказано" />
      {c.movedReasons.length > 0 && (
        <>
          <h3 className="text-small font-bold text-ink-soft">Причини перенесень</h3>
          <RankBars rows={c.movedReasons} note={(r) => share(r.n, c.movedWithReason)} />
        </>
      )}
      <Table
        head={['Лікар', 'У розкладі', 'Скасовано', 'Перенесено']}
        empty="Скасованих і перенесених візитів за період немає"
        rows={c.doctors.map((d) => [d.name, d.name, formatInt(d.visits), <>{formatInt(d.cancelled)}{sub(share(d.cancelled, d.visits))}</>, <>{formatInt(d.moved)}{sub(share(d.moved, d.visits))}</>])}
      />
      <p className="text-micro font-medium text-ink-muted">За датою візиту. Причини вказують адміністратори: «Дзвінки» → «Скасування».</p>
    </Card>
  );
}

function Quality({ data }) {
  const q = data.quality;
  return (
    <Card title="Оцінки після візиту">
      <Facts items={[
        ['Анкет надіслано', formatInt(q.invited)],
        ['Заповнили', formatInt(q.completed), share(q.completed, q.invited)],
        ['Оцінок за період', formatInt(q.answers)],
      ]}
      />
      <Table
        head={['Лікар', 'Оцінок', 'CSAT', 'NPS']}
        empty="Оцінок за період немає"
        rows={q.doctors.map((d) => [d.name, d.name, formatInt(d.n), formatValue('pct', d.csat), formatValue('score', d.nps)])}
      />
      <p className="text-micro font-medium text-ink-muted">Коли оцінок у лікаря менше 10, відсоток легко змінюється від однієї відповіді.</p>
    </Card>
  );
}

function Support({ data }) {
  const s = data.support;
  return (
    <Card title="Підтримка">
      <Facts items={[
        ['Звернення', formatInt(s.dialogs), `${formatInt(s.repeat)} повторних`],
        ['Перша відповідь', formatDuration(s.firstResponseWork), 'у робочий час, медіана'],
        ['Поза робочим часом', formatDuration(s.firstResponseOff), 'медіана'],
        [`Чекали понад ${s.slaMinutes} хв`, formatInt(s.late), `у робочий час, з ${formatInt(s.answered)} відповідей`],
      ]}
      />
      <p className="text-micro font-medium text-ink-muted">Робочий час клініки: пн–пт 9:00–19:00, сб–нд 9:00–16:00.</p>
    </Card>
  );
}

function Shop({ data }) {
  const s = data.shop;
  const split = (obj, names) => Object.entries(obj).map(([k, n]) => `${names[k] || k} ${formatInt(n)}`).join(' · ');
  return (
    <Card title="Магазин">
      {s.orders === 0 ? (
        <p className="text-small text-ink-soft">
          Замовлень за період у базі немає. Поки магазин надсилає замовлення старим шляхом, повз бекенд, вони сюди не потрапляють: з&apos;являться після переходу на одного бота.
        </p>
      ) : (
        <>
          <Facts items={[
            ['Замовлень', formatInt(s.orders)],
            ['Сума', formatValue('uah', s.revenue)],
            ['Середній чек', formatValue('uah', Math.round(s.revenue / s.orders))],
          ]}
          />
          <p className="text-small text-ink-soft">Доставка: {split(s.delivery, DELIVERY)}. Оплата: {split(s.payment, PAYMENT)}.</p>
          <Table
            head={['Товар', 'Штук', 'Сума']}
            rows={s.top.map((t) => [t.label, t.label, formatInt(t.qty), formatValue('uah', t.sum)])}
          />
        </>
      )}
    </Card>
  );
}

function Team({ data }) {
  return (
    <Card title="Команда">
      <Table
        head={['Працівник', 'Відповіді пацієнтам', 'Дзвінки', 'Завдання', 'Через панель']}
        empty="За період дій команди немає"
        rows={data.team.map((t) => [t.name, <>{t.name}{!t.active && sub('доступ вимкнено')}</>, formatInt(t.replies), formatInt(t.calls), formatInt(t.tasks), formatValue('pct', t.panelShare)])}
      />
      <p className="text-micro font-medium text-ink-muted">«Через панель» — частка відповідей, відміток дзвінків і завдань, зроблених у вебпанелі, а не в боті чи групі з гілками.</p>
    </Card>
  );
}
