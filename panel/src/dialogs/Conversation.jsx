import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Archive, ArrowDown, Check, ChevronLeft, Compass, CornerUpRight, FileText, Image, Loader2, MessageCircleOff, Mic, Paperclip,
  RotateCcw, Sparkles, User, UserCheck, Video,
} from 'lucide-react';
import { ActionMenu, Avatar, IconButton, StatusBadge } from '../components/ui.jsx';
import { isForeign, mediaLabel, statusOf, waitingSince } from '../lib/dialogs.js';
import { plural } from '../lib/plural.js';
import { dayKey, formatDay, formatTime, formatWaiting } from '../lib/time.js';
import { Composer } from './Composer.jsx';

const MEDIA_ICON = { photo: Image, document: FileText, voice: Mic, video: Video };

// Системні записи без роду: «Взято в роботу: Ганна Тестова»
export function eventText(item, { meId, staffById }) {
  const name = (id) => (id === meId ? null : staffById[id]?.name || 'колега');
  switch (item.kind) {
    case 'opened': return [Sparkles, 'Нове звернення'];
    case 'reopened': return [RotateCcw, 'Відкрито знову: пацієнт написав'];
    case 'taken': return [UserCheck, name(item.staffId) ? `Взято в роботу: ${name(item.staffId)}` : 'Ви взяли в роботу'];
    case 'handed_over': return [CornerUpRight, name(item.toId) ? `Передано: ${name(item.toId)}` : 'Розмову передано вам'];
    case 'closed': return [Archive, name(item.staffId) ? `Закрито: ${name(item.staffId)}` : 'Ви закрили розмову'];
    default: return [Sparkles, item.kind];
  }
}

function Attachment({ media }) {
  const Icon = MEDIA_ICON[media.type] || Paperclip;
  return (
    <div className="attachment mb-1 max-w-full">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-field bg-surface-app text-ink-soft"><Icon size={20} aria-hidden="true" /></span>
      <span className="grid min-w-0"><b className="truncate">{media.name || mediaLabel(media)}</b><span className="text-micro text-ink-muted">{media.size || media.duration || 'Відкрити можна в боті'}</span></span>
    </div>
  );
}

function Message({ item, ctx, blocked, canResend, onResend }) {
  if (item.dir === 'event') {
    const [Icon, text] = eventText(item, ctx);
    return <p className="msg-system"><Icon size={14} aria-hidden="true" className="shrink-0" /><span>{text} · <span className="tabular-nums">{formatTime(item.at)}</span></span></p>;
  }
  const mine = item.dir === 'out';
  const failed = item.delivery === 'failed';
  const author = item.staffId === ctx.meId ? `Ви · ${ctx.staffById[ctx.meId].name}` : ctx.staffById[item.staffId]?.name;
  return (
    <div className={`msg ${mine ? 'msg-team' : 'msg-patient'} ${failed ? 'msg-failed' : ''}`}>
      {mine ? <p className="msg-author">{author}</p> : <span className="sr-only">Пацієнт:</span>}
      {item.media && <Attachment media={item.media} />}
      {item.text && <p className="whitespace-pre-wrap break-words">{item.text}</p>}
      <p className="msg-meta">
        {formatTime(item.at)}
        {item.delivery === 'ok' && <><Check size={14} aria-hidden="true" />Доставлено</>}
        {item.delivery === 'sending' && <><Loader2 size={14} aria-hidden="true" className="animate-spin" />Надсилається</>}
      </p>
      {failed && (
        <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-status-error-line pt-1.5 text-small font-bold text-status-error">
          <span className="min-w-0 flex-1">Не доставлено: {item.error}.{blocked && ' Зателефонуйте.'}</span>
          {canResend && <button type="button" className="btn-danger btn-xs" onClick={() => onResend(item.text)}>Надіслати ще раз</button>}
        </div>
      )}
    </div>
  );
}

export function ConversationSkeleton() {
  return (
    <section className="flex min-h-0 flex-col bg-surface-chat" aria-busy="true" aria-label="Завантаження розмови">
      <div className="flex min-h-topbar items-center gap-2.5 border-b border-ink-line bg-surface-panel px-4"><span className="avatar !bg-surface-skeleton" /><span className="grid flex-1 gap-1.5"><span className="skeleton w-44" /><span className="skeleton !h-2.5 w-28" /></span></div>
      <div className="chat-feed flex-1 justify-end">
        {['self-start w-3/5', 'self-end w-2/5', 'self-start w-1/3', 'self-end w-1/2'].map((c) => <span key={c} className={`skeleton !h-14 !rounded-bubble ${c}`} />)}
      </div>
    </section>
  );
}

// Екран монтується заново для кожної розмови (key у DialogsScreen)
export function Conversation({ dialog, snap, staffById, now, narrow, showCard, draft, pending, error, setText, outbox, actions, onBack, onCard, inputRef }) {
  const feed = useRef(null);
  const stick = useRef(true); // стрічка «прилипає» до низу, доки людина не прогорнула вгору
  const [openedAt] = useState(() => Date.now());
  const [below, setBelow] = useState(false);
  const { meId } = snap;
  const { patient } = dialog;
  const ctx = { meId, staffById };
  const foreign = isForeign(dialog, meId);
  const owner = staffById[dialog.assigneeId];
  const since = waitingSince(dialog);

  // Що прийшло, поки розмова відкрита і ще без відповіді
  const lastOut = dialog.items.findLast((i) => i.dir === 'out')?.at || 0;
  const border = Math.max(openedAt, lastOut);
  const unseen = dialog.items.filter((i) => i.dir === 'in' && i.at > border);
  const newSinceDraft = Boolean(draft && unseen.some((i) => i.at > draft.startedAt));

  const toEnd = () => {
    feed.current.scrollTop = feed.current.scrollHeight;
    stick.current = true;
    setBelow(false);
  };
  const count = dialog.items.length;
  const lastDir = dialog.items.at(-1)?.dir;
  useLayoutEffect(() => {
    if (stick.current || lastDir === 'out') toEnd();
    else setBelow(true);
  }, [count, lastDir]);
  // Клавіатура телефона чи довга чернетка звужують стрічку — останнє повідомлення лишається видно
  useEffect(() => {
    const ro = new ResizeObserver(() => { if (stick.current) toEnd(); });
    ro.observe(feed.current);
    return () => ro.disconnect();
  }, []);

  const closed = dialog.status === 'closed';
  const who = dialog.assigneeId === meId ? 'ви' : owner?.name;
  const sub = !owner ? 'без відповідального' : closed ? `останній відповідальний: ${who}` : foreign ? `веде ${who}` : 'ведете ви';

  return (
    <section aria-label={`Розмова: ${patient.name}`} className="flex min-h-0 min-w-0 flex-col bg-surface-chat">
      <div className="flex min-h-topbar shrink-0 items-center gap-2 border-b border-ink-line bg-surface-panel px-3 py-2 md:px-4">
        {onBack && <IconButton icon={ChevronLeft} label="До черги" className="btn-ghost -ml-2" onClick={onBack} />}
        {!narrow && <Avatar name={patient.name} />}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-extrabold leading-tight" title={patient.name}>{patient.name}</h2>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
            <StatusBadge status={statusOf(dialog)} />
            <span className="truncate text-micro text-ink-muted" title={sub}>{since ? `${formatWaiting(since, now)} · ` : ''}{sub}</span>
          </div>
        </div>
        {!dialog.assigneeId && !closed && !narrow && <button type="button" className="btn-secondary btn-xs shrink-0" onClick={actions.take}><UserCheck size={16} aria-hidden="true" />Взяти</button>}
        {dialog.assigneeId === meId && !closed && !narrow && (
          <>
            <IconButton icon={CornerUpRight} label="Передати колезі" onClick={actions.transfer} />
            <IconButton icon={Archive} label="Закрити розмову" onClick={actions.close} />
          </>
        )}
        {showCard && <IconButton icon={User} label="Картка пацієнта" onClick={onCard} />}
        <ActionMenu items={[
          (dialog.assigneeId !== meId || closed) && { label: closed ? 'Відкрити знову' : foreign ? 'Взяти собі' : 'Взяти', icon: closed ? RotateCcw : UserCheck, hint: narrow || closed ? null : 'T', onSelect: actions.take },
          { label: 'Передати колезі', icon: CornerUpRight, onSelect: actions.transfer },
          { label: 'Уточнити джерело', icon: Compass, hint: dialog.source, onSelect: actions.source },
          !closed && 'sep',
          !closed && { label: 'Закрити розмову', icon: Archive, danger: true, onSelect: actions.close },
        ]} />
      </div>

      {foreign && (
        <p className="flex shrink-0 items-center gap-2 border-b border-ink-line bg-status-progress-soft px-4 py-2 text-small font-bold text-status-progress" role="status">
          <UserCheck size={16} aria-hidden="true" className="shrink-0" />Розмову веде {owner.name}. Ви можете читати.
        </p>
      )}

      <div className="relative min-h-0 flex-1">
        <div
          ref={feed} role="log" aria-label="Повідомлення" tabIndex={0} className="thin-scrollbar h-full overflow-y-auto"
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
            if (stick.current) setBelow(false);
          }}
        >
          <div className="chat-feed mx-auto min-h-full w-full max-w-chat justify-end">
            {dialog.more && <p className="msg-system"><span>Старіші повідомлення тут не показано</span></p>}
            {dialog.items.map((item, i) => (
              <div key={item.id} className="contents">
                {(i === 0 || dayKey(item.at) !== dayKey(dialog.items[i - 1].at)) && <p className="day-sep">{formatDay(item.at, now)}</p>}
                {item.id === unseen[0]?.id && (
                  <p className="flex items-center gap-2 text-micro text-pink-700 before:h-px before:flex-1 before:bg-pink-200 after:h-px after:flex-1 after:bg-pink-200">
                    {plural(unseen.length, 'нове повідомлення', 'нові повідомлення', 'нових повідомлень')}
                  </p>
                )}
                <Message item={item} ctx={ctx} blocked={patient.blocked} canResend={!patient.blocked && !foreign && !pending} onResend={(text) => outbox.enqueue(dialog.id, text, dialog.lastIn)} />
              </div>
            ))}
          </div>
        </div>
        {below && <button type="button" className="btn-secondary btn-xs absolute bottom-3 left-1/2 -translate-x-1/2 shadow-raised" onClick={toEnd}><ArrowDown size={16} aria-hidden="true" />Нове повідомлення</button>}
      </div>

      <div className="mx-auto w-full max-w-chat shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1 md:px-4 md:pb-4">
        <Composer
          dialog={dialog} owner={owner} foreign={foreign} draft={draft} pending={pending} error={error} newSinceDraft={newSinceDraft} narrow={narrow} inputRef={inputRef}
          setText={setText} onSend={(text) => outbox.enqueue(dialog.id, text, dialog.lastIn)} onCancel={() => outbox.cancel(dialog.id)} onTake={actions.take}
        />
      </div>
    </section>
  );
}
