import { useCallback, useEffect, useState } from 'react';
import { Empty, Failed, Fresh, Stale } from '../components/Common.jsx';
import { Icon, Skeleton } from '../components/ui.jsx';
import { VisitRow } from '../components/Visit.jsx';
import { useCab } from '../lib/cab.js';
import { useAction, useLive } from '../lib/hooks.js';
import { year } from '../lib/time.js';

const Book = ({ className, wide }) => <div className={className}><a className={`btn-primary ${wide ? 'w-full' : ''}`} href="#/book"><Icon name="calendar-plus" />Записатися</a></div>;

function Upcoming() {
  const { data, card } = useCab();
  const mine = data.visits.filter((v) => v.card === card.id);
  const family = data.visits.filter((v) => v.card !== card.id);
  return (
    <>
      <Stale />
      {mine.length ? <div className="visit-list">{mine.map((v) => <VisitRow key={v.id} visit={v} />)}</div>
        : <Empty title="Майбутніх візитів немає">Залиште запит, і ми підберемо час.</Empty>}
      {family.length > 0 && (
        <section className="cab-block"><h2 className="cab-h2">Візити родини</h2><div className="visit-list">{family.map((v) => <VisitRow key={v.id} visit={v} tag />)}</div></section>
      )}
    </>
  );
}

function Past() {
  const { api, card } = useCab();
  const first = useLive(useCallback(() => api.past(card.id), [api, card.id]));
  const [older, setOlder] = useState({ visits: [], more: false });
  useEffect(() => { setOlder({ visits: [], more: Boolean(first.data?.more) }); }, [first.data]);
  const rows = [...(first.data?.visits || []), ...older.visits];
  const next = useAction(async () => {
    const page = await api.past(card.id, rows.at(-1).start);
    const known = new Set(rows.map((v) => v.id));
    setOlder({ visits: [...older.visits, ...page.visits.filter((v) => !known.has(v.id))], more: page.more });
  });
  if (first.error) return <Failed title="Не вдалося показати візити" onRetry={first.reload} />;
  if (!first.data) return <Skeleton />;
  if (!rows.length) {
    return (
      <Empty title="Минулих візитів немає">
        {first.data.history ? 'Тут буде історія ваших візитів.' : "Історію за попередні роки ми додаємо вночі. Зазирніть завтра."}
      </Empty>
    );
  }
  const byYear = rows.reduce((m, v) => m.set(year(v.start), [...(m.get(year(v.start)) || []), v]), new Map());
  return (
    <>
      {[...byYear].map(([y, list]) => (
        <section key={y} className="cab-block"><h2 className="cab-h2">{y}</h2><div className="visit-list">{list.map((v) => <VisitRow key={v.id} visit={v} open={false} />)}</div></section>
      ))}
      {next.error && <Failed title="Не вдалося показати давніші візити" onRetry={next.run} />}
      {older.more && !next.error && <button type="button" className="btn-secondary justify-self-start" aria-disabled={next.busy || undefined} onClick={next.run}>{next.busy ? 'Завантажуємо' : 'Показати давніші'}</button>}
      {!older.more && !first.data.history && <p className="text-sm text-ink-soft">Давніші візити додамо вночі.</p>}
    </>
  );
}

export function Visits({ tab }) {
  const { card } = useCab();
  const past = tab === 'past';
  return (
    <main className="cab-main">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1"><h1 className="cab-title">Візити</h1><Fresh /></div>
        <Book className="cab-only-w" />
      </div>
      <div className="tabs cab-tabs" role="tablist" aria-label="Візити">
        <a role="tab" className="tab" aria-selected={!past} href="#/visits">Майбутні</a>
        <a role="tab" className="tab" aria-selected={past} href="#/visits/past">Минулі</a>
      </div>
      {past ? <Past key={card.id} /> : <Upcoming />}
      <Book className="cab-only-m" wide />
    </main>
  );
}
