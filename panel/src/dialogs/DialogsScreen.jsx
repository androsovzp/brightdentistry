import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, MessageCircle, X } from 'lucide-react';
import { Confirm, EmptyState, IconButton, PickDialog } from '../components/ui.jsx';
import { isForeign, matchesQuery, queueOf, sortDialogs } from '../lib/dialogs.js';
import { Conversation, ConversationSkeleton } from './Conversation.jsx';
import { PatientAside } from './PatientAside.jsx';
import { Queue } from './Queue.jsx';

const firstQueue = (snap) => (snap.dialogs.some((d) => queueOf(d, snap.meId) === 'unassigned') ? 'unassigned' : 'mine');
const lastIn = (d) => d.items.findLast((i) => i.dir === 'in')?.at || 0;

// Порядок рядків «застигає», коли людина відкриває чергу: нові розмови не зсувають список під курсором,
// а чекають за кнопкою «3 нові розмови». Рядок, що перейшов до іншої черги, зникає, коли він не вибраний і курсор не над списком.
function useStableOrder({ ideal, all, orderKey, selectedId, hovering }) {
  const freeze = () => ({ key: orderKey, ids: ideal.map((d) => d.id), seen: Object.fromEntries(ideal.map((d) => [d.id, lastIn(d)])) });
  const [order, setOrder] = useState(freeze);
  const idealIds = new Set(ideal.map((d) => d.id));
  const known = new Set(order.ids);
  const rows = order.ids.map((id) => all.find((d) => d.id === id)).filter(Boolean);
  const added = ideal.filter((d) => !known.has(d.id));
  const updated = ideal.filter((d) => known.has(d.id) && d.unread && d.id !== selectedId && lastIn(d) > order.seen[d.id]);
  const gone = rows.some((d) => !idealIds.has(d.id) && d.id !== selectedId);

  let next = null;
  if (order.key !== orderKey || (rows.length === 0 && added.length > 0)) next = freeze();
  else if (gone && !hovering) next = { ...order, ids: order.ids.filter((id) => idealIds.has(id) || id === selectedId) };
  if (next) setOrder(next);

  return { rows, fresh: { count: added.length + updated.length, onlyNew: updated.length === 0 }, refresh: () => setOrder(freeze()) };
}

export function DialogsScreen({ api, snap, now, route, navigate, drafts, setDraft, files, setFiles, outbox, notify, wide, narrow, onKeys }) {
  const [tab, setTabState] = useState(() => firstQueue(snap));
  const [sort, setSort] = useState('waiting');
  const [query, setQuery] = useState('');
  const [hovering, setHovering] = useState(false);
  const [modal, setModal] = useState(null); // 'take' | 'transfer' | 'close' | 'source'
  const inputRef = useRef(null);

  const staffById = useMemo(() => Object.fromEntries(snap.staff.map((s) => [s.id, s])), [snap.staff]);
  const selectedId = Number(route[1]) || null;
  const dialog = snap.dialogs.find((d) => d.id === selectedId) || null;
  const cardOpen = Boolean(dialog) && route[2] === 'card' && !wide;

  const ideal = useMemo(
    () => sortDialogs(snap.dialogs.filter((d) => queueOf(d, snap.meId) === tab && matchesQuery(d, query)), tab === 'closed' ? 'recent' : sort),
    [snap.dialogs, snap.meId, tab, query, sort],
  );
  const { rows, fresh, refresh } = useStableOrder({ ideal, all: snap.dialogs, orderKey: `${tab}|${sort}|${query}`, selectedId, hovering });

  const setTab = (next) => { setQuery(''); setTabState(next); };
  const open = useCallback((id) => navigate(`dialogs/${id}`, { replace: !narrow }), [navigate, narrow]);
  const run = useCallback(async (fn, done) => {
    try {
      await fn();
      if (done) notify(done);
    } catch (e) {
      notify({ text: `Не вдалося: ${e.message}${e.status ? '' : '. Спробуйте ще раз'}` }); // відмова сервера — не збій: повтор не допоможе
    }
  }, [notify]);

  // Прочитано, коли розмову видно на екрані
  const unread = Boolean(dialog?.unread) && !snap.loading;
  useEffect(() => { if (unread) api.markRead(selectedId); }, [api, selectedId, unread]);

  const take = useCallback(() => {
    if (!dialog) return;
    if (isForeign(dialog, snap.meId)) setModal('take');
    else if (dialog.assigneeId !== snap.meId || dialog.status === 'closed') run(() => api.take(dialog.id), { text: 'Розмова тепер у вкладці «Мої»' });
  }, [api, dialog, run, snap.meId]);
  const actions = { take, transfer: () => setModal('transfer'), close: () => setModal('close'), source: () => setModal('source') };

  // Клавіші працюють за місцем на клавіатурі (code), тож і в українській розкладці
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape' && selectedId && outbox.pending[selectedId]) { outbox.cancel(selectedId); return; }
      if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select, [role=menu]')) return;
      if (e.key === '?' || (e.shiftKey && e.code === 'Slash')) { e.preventDefault(); onKeys(); return; }
      if (e.shiftKey) return;
      if (e.code === 'KeyJ' || e.code === 'KeyK') {
        if (!rows.length) return;
        e.preventDefault();
        const i = rows.findIndex((d) => d.id === selectedId);
        const next = i < 0 ? 0 : i + (e.code === 'KeyJ' ? 1 : -1);
        if (rows[next]) open(rows[next].id);
      } else if (e.code === 'KeyR' && inputRef.current) {
        e.preventDefault();
        inputRef.current.focus();
      } else if (e.code === 'KeyT' && dialog) {
        e.preventDefault();
        take();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, selectedId, dialog, outbox, open, take, onKeys]);

  const queue = (
    <Queue
      visible={rows} fresh={fresh} onShowFresh={refresh} onHover={setHovering} tab={tab} setTab={setTab} sort={sort} setSort={setSort}
      query={query} setQuery={setQuery} selectedId={selectedId} drafts={drafts} snap={snap} staffById={staffById} now={now} onOpen={open}
    />
  );

  let middle;
  if (snap.loading) {
    middle = <ConversationSkeleton />;
  } else if (dialog) {
    middle = (
      <Conversation
        key={dialog.id} dialog={dialog} snap={snap} staffById={staffById} now={now} narrow={narrow} showCard={!wide} inputRef={inputRef}
        api={api} files={files[dialog.id]} draft={drafts[dialog.id]} pending={outbox.pending[dialog.id]} error={outbox.errors[dialog.id]} outbox={outbox} actions={actions}
        setText={(text) => { outbox.setError(dialog.id, null); setDraft(dialog.id, text); }}
        setFiles={(next) => { outbox.setError(dialog.id, null); setFiles(dialog.id, next); }}
        onBack={narrow ? () => navigate('dialogs') : null} onCard={() => navigate(`dialogs/${dialog.id}/card`)}
      />
    );
  } else {
    middle = (
      <section className="min-h-0 bg-surface-chat" aria-label="Розмова">
        <EmptyState icon={MessageCircle} title={rows.length ? 'Оберіть розмову зліва' : 'Черга порожня'}>
          {rows.length ? <>Або натисніть <span className="kbd">J</span>, щоб відкрити першу в черзі.</> : "Нові звернення з'являться самі."}
        </EmptyState>
      </section>
    );
  }

  const card = dialog && !snap.loading && (
    <PatientAside key={dialog.id} dialog={dialog} snap={snap} staffById={staffById} now={now} narrow={narrow} notify={notify} />
  );
  const closeCard = () => navigate(`dialogs/${selectedId}`, { replace: true });

  return (
    <>
      {narrow ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)]">
          {cardOpen && !snap.loading ? (
            <section aria-label="Картка пацієнта" className="flex min-h-0 flex-col bg-surface-panel">
              <div className="flex min-h-topbar shrink-0 items-center gap-2 border-b border-ink-line px-3">
                <IconButton icon={ChevronLeft} label="До розмови" className="btn-ghost -ml-2" onClick={closeCard} />
                <p className="screen-title">Картка пацієнта</p>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">{card}</div>
            </section>
          ) : dialog && !snap.loading ? middle : queue}
        </div>
      ) : (
        <div className="relative grid min-h-0 flex-1 grid-cols-[20rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] xl:grid-cols-[theme(spacing.list)_minmax(0,1fr)_theme(spacing.aside)] min-[1600px]:grid-cols-[theme(spacing.list-wide)_minmax(0,1fr)_theme(spacing.aside-wide)]">
          {queue}
          {middle}
          {wide && <aside aria-label="Картка пацієнта" className="thin-scrollbar min-h-0 overflow-y-auto border-l border-ink-line bg-surface-panel">{card}</aside>}
          {cardOpen && card && (
            <div
              className="absolute inset-0 z-20 flex justify-end bg-ink/30"
              onPointerDown={(e) => e.target === e.currentTarget && closeCard()} onKeyDown={(e) => e.key === 'Escape' && closeCard()}
            >
              <aside aria-label="Картка пацієнта" className="w-aside-wide overflow-y-auto bg-surface-panel shadow-overlay">
                <div className="flex justify-end px-2 pt-2"><IconButton icon={X} label="Закрити картку" className="btn-ghost" autoFocus onClick={closeCard} /></div>
                {card}
              </aside>
            </div>
          )}
        </div>
      )}

      {modal === 'take' && dialog && (
        <Confirm title="Взяти розмову собі?" action="Взяти собі" onClose={() => setModal(null)} onConfirm={() => run(() => api.take(dialog.id), { text: 'Розмова тепер у вкладці «Мої»' })}>
          Зараз її веде {staffById[dialog.assigneeId].name}. Далі відповідатимете ви.
        </Confirm>
      )}
      {modal === 'close' && dialog && (
        <Confirm
          title="Закрити розмову?" action="Закрити розмову" onClose={() => setModal(null)}
          onConfirm={() => run(() => api.close(dialog.id), { text: 'Розмову закрито', action: 'Відкрити знову', onAction: () => run(() => api.take(dialog.id)) })}
        >
          {dialog.awaitingReply ? 'Пацієнт ще чекає на відповідь. ' : ''}Розмова перейде в «Закриті» й відкриється сама, якщо пацієнт напише.
        </Confirm>
      )}
      {modal === 'transfer' && dialog && (
        <PickDialog
          title="Кому передати розмову?" action="Передати" onClose={() => setModal(null)}
          options={snap.staff.filter((s) => s.active && s.id !== snap.meId && s.id !== dialog.assigneeId).map((s) => ({
            value: s.id, label: s.name, avatar: true,
            hint: s.duty ? 'черговий' : `${snap.dialogs.filter((d) => d.status !== 'closed' && d.assigneeId === s.id).length} у роботі`,
          }))}
          onPick={(id) => run(() => api.handover(dialog.id, id), { text: `Передано: ${staffById[id].name}` })}
        />
      )}
      {modal === 'source' && dialog && (
        <PickDialog
          title="Звідки прийшов пацієнт?" action="Зберегти" current={dialog.sourceId} onClose={() => setModal(null)}
          options={snap.sources.map((s) => ({ value: s.id, label: s.label }))}
          onPick={(id) => run(() => api.setSource(dialog.id, id), { text: `Джерело: ${snap.sources.find((s) => s.id === id).label}` })}
        />
      )}
    </>
  );
}
