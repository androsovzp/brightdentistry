import { useEffect, useRef } from 'react';
import { Archive, ArrowUp, ArrowUpDown, Inbox, Search, SearchX } from 'lucide-react';
import { Avatar, Counter, EmptyState, IconButton, StatusBadge } from '../components/ui.jsx';
import { isForeign, lastMessage, LATE_AFTER_MIN, previewText, QUEUES, queueOf, rowBadge, shortName, waitingSince } from '../lib/dialogs.js';
import { plural } from '../lib/plural.js';
import { formatMoment, formatWaiting } from '../lib/time.js';

const TABS = ['unassigned', 'mine', 'others'];

function Row({ dialog, selected, moved, draft, meId, staffById, now, onOpen }) {
  const { patient } = dialog;
  const since = waitingSince(dialog);
  const last = lastMessage(dialog);
  const late = Boolean(since) && now - since >= LATE_AFTER_MIN * 60_000;
  const unread = dialog.unread && !selected;
  const owner = staffById[dialog.assigneeId];
  let preview = previewText(dialog, meId, staffById);
  if (moved && isForeign(dialog, meId)) preview = `Веде ${shortName(owner.name)}`;
  else if (isForeign(dialog, meId) && last?.dir === 'in') preview = `${shortName(owner.name)} · ${preview}`;
  return (
    <button
      type="button" role="option" aria-selected={selected} className="list-row" title={patient.name} data-id={dialog.id}
      data-unread={unread} data-late={late} data-closed={dialog.status === 'closed'} onClick={() => onOpen(dialog.id)}
    >
      <Avatar name={patient.name} className={dialog.status === 'closed' ? 'avatar-quiet' : ''} />
      <span className="list-row-line">
        <span className="list-row-name">{patient.name}</span>
        {unread && <span className="list-row-dot" role="img" aria-label="Непрочитане" />}
        <span className="list-row-time">{since ? formatWaiting(since, now) : last && formatMoment(last.at, now)}</span>
      </span>
      <span className="list-row-line">
        <span className="list-row-preview">
          {draft ? <><b className="text-pink-700">Чернетка:</b> {draft}</> : preview}
        </span>
        <StatusBadge status={rowBadge(dialog)} />
      </span>
    </button>
  );
}

const SkeletonRows = () => Array.from({ length: 10 }, (_, i) => (
  <div key={i} className="list-row pointer-events-none">
    <span className="avatar !bg-surface-skeleton" />
    <span className="list-row-line"><span className={`skeleton ${['w-3/4', 'w-1/2', 'w-2/3'][i % 3]}`} /></span>
    <span className="list-row-line"><span className={`skeleton !h-2.5 ${['w-5/6', 'w-2/3', 'w-3/4'][i % 3]}`} /></span>
  </div>
));

const EMPTY = {
  unassigned: ['Усі розмови розібрано', "Нові звернення з'являться тут самі."],
  mine: ['У вас немає розмов', 'Візьміть розмову з вкладки «Без відповідального».'],
  others: ['У колег немає розмов', null],
  closed: ['Закритих розмов немає', null],
};

export function Queue({
  visible, fresh, onShowFresh, onHover, tab, setTab, sort, setSort, query, setQuery, selectedId, drafts, snap, staffById, now, onOpen,
}) {
  const counts = Object.fromEntries(Object.keys(QUEUES).map((q) => [q, 0]));
  snap.dialogs.forEach((d) => { counts[queueOf(d, snap.meId)] += 1; });
  const list = useRef(null);

  useEffect(() => { list.current?.scrollTo(0, 0); }, [tab]);
  // Відкриту з клавіатури розмову видно в черзі
  useEffect(() => {
    list.current?.querySelector(`[data-id="${selectedId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  const onTabKey = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = TABS.indexOf(tab);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length];
    setTab(next);
    e.currentTarget.querySelector(`[data-tab="${next}"]`).focus();
  };
  const focusTab = TABS.includes(tab) ? tab : TABS[0];

  return (
    <section aria-label="Черга розмов" className="flex min-h-0 min-w-0 flex-col border-ink-line bg-surface-panel md:border-r">
      <div className="tabs tabs-queue shrink-0" role="tablist" aria-label="Черги" onKeyDown={onTabKey}>
        {TABS.map((q) => (
          <button key={q} type="button" role="tab" data-tab={q} aria-selected={tab === q} tabIndex={q === focusTab ? 0 : -1} className="tab" onClick={() => setTab(q)}>
            {QUEUES[q]}<Counter value={snap.loading ? 0 : counts[q]} />
          </button>
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-1.5 border-b border-ink-line px-3 py-1.5">
        <label className="flex h-control min-w-0 flex-1 items-center gap-1.5 rounded-field border-[1.5px] border-ink-field px-2.5 text-ink-muted focus-within:border-pink-600 focus-within:ring-[3px] focus-within:ring-pink-100">
          <Search size={16} aria-hidden="true" className="shrink-0" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Пошук у черзі: ім'я, телефон, текст" placeholder="Ім'я, телефон, текст" className="w-full min-w-0 bg-transparent text-sm text-ink placeholder:text-ink-muted focus-visible:!shadow-none" />
        </label>
        {tab !== 'closed' && (
          <IconButton
            icon={ArrowUpDown} aria-pressed={sort === 'waiting'} className={sort === 'waiting' ? 'btn-secondary !border-pink-600 !bg-pink-50' : 'btn-secondary'}
            label="Спершу ті, що чекають відповіді" onClick={() => setSort(sort === 'waiting' ? 'recent' : 'waiting')}
          />
        )}
        <button type="button" aria-pressed={tab === 'closed'} className={`btn-secondary btn-xs shrink-0 ${tab === 'closed' ? '!border-pink-600 !bg-pink-100' : ''}`} onClick={() => setTab(tab === 'closed' ? 'unassigned' : 'closed')}>
          <Archive size={16} aria-hidden="true" />Закриті
        </button>
      </div>
      {fresh.count > 0 && !snap.loading && (
        <div className="flex shrink-0 justify-center border-b border-ink-line p-1.5">
          <button type="button" className="btn-secondary btn-xs" onClick={() => { onShowFresh(); list.current?.scrollTo(0, 0); }}>
            <ArrowUp size={16} aria-hidden="true" />
            {fresh.onlyNew ? plural(fresh.count, 'нова розмова', 'нові розмови', 'нових розмов') : `Нові повідомлення · ${fresh.count}`}
          </button>
        </div>
      )}
      <div
        ref={list} role="listbox" aria-label={QUEUES[tab]} aria-busy={snap.loading} className="thin-scrollbar min-h-0 flex-1 overflow-y-auto"
        onPointerEnter={(e) => e.pointerType === 'mouse' && onHover(true)} onPointerLeave={() => onHover(false)}
      >
        {snap.loading && <SkeletonRows />}
        {!snap.loading && visible.map((d) => (
          <Row
            key={d.id} dialog={d} selected={d.id === selectedId} moved={queueOf(d, snap.meId) !== tab}
            draft={d.id === selectedId ? null : drafts[d.id]?.text} meId={snap.meId} staffById={staffById} now={now} onOpen={onOpen}
          />
        ))}
        {tab === 'closed' && snap.closedMore && visible.length > 0 && <p className="p-3 text-center text-small text-ink-muted">Показано лише останні закриті розмови</p>}
        {!snap.loading && visible.length === 0 && (query.trim()
          ? <EmptyState icon={SearchX} title="Нічого не знайдено" action={<button type="button" className="btn-secondary btn-xs" onClick={() => setQuery('')}>Скинути пошук</button>}>Шукаємо лише в цій черзі. Спробуйте іншу вкладку або «Закриті».</EmptyState>
          : <EmptyState icon={Inbox} title={EMPTY[tab][0]}>{EMPTY[tab][1]}</EmptyState>)}
      </div>
    </section>
  );
}
