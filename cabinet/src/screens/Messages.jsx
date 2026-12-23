import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Attachment } from '../components/Attachment.jsx';
import { Failed, Write } from '../components/Common.jsx';
import { Icon, Note, Skeleton } from '../components/ui.jsx';
import { useCab } from '../lib/cab.js';
import { HOURS, tel } from '../lib/clinic.js';
import { useAction, useLive } from '../lib/hooks.js';
import { dayLabel, parts, time } from '../lib/time.js';

function Message({ item, now, first }) {
  return (
    <>
      {first && <p className="day-sep">{dayLabel(item.at, now)}</p>}
      <div className={`msg ${item.mine ? 'msg-team' : 'msg-patient'}`}>
        {!item.mine && <p className="msg-author">Відділ турботи Bright</p>}
        {item.mine && <span className="sr-only">Ви:</span>}
        {item.media && <Attachment item={item} />}
        {item.text && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.text}</p>}
        <p className="msg-meta">{time(item.at)}</p>
      </div>
    </>
  );
}

const nearEnd = () => document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 160;

// Розмову тут лише читають. Відповідь пишуть у Telegram — вона з'явиться й тут
export function Messages() {
  const { api, bot, data, now, reload } = useCab();
  const live = useLive(api.messages, 10_000);
  const [old, setOld] = useState({ items: [], more: null });
  const stick = useRef(true);

  const page = live.data;
  const known = new Set(page?.items.map((i) => i.id));
  const items = page ? [...old.items.filter((i) => !known.has(i.id)), ...page.items] : [];
  const more = old.more ?? page?.more;
  const lastId = items.at(-1)?.id;
  const lastTheirs = items.findLast((i) => !i.mine)?.id;

  const older = useAction(async () => {
    const before = document.documentElement.scrollHeight;
    const next = await api.older(items[0].id);
    stick.current = false;
    setOld({ items: [...next.items, ...items], more: next.more });
    requestAnimationFrame(() => window.scrollBy(0, document.documentElement.scrollHeight - before)); // те, що читали, лишається на місці
  });

  useEffect(() => {
    const onScroll = () => { stick.current = nearEnd(); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  // Нове повідомлення прокручуємо, лише якщо людина була внизу розмови
  useLayoutEffect(() => { if (stick.current) window.scrollTo(0, document.documentElement.scrollHeight); }, [lastId]);

  // Відповідь на екрані — прочитана: лічильник у меню зникає
  useEffect(() => {
    if (!lastTheirs) return undefined;
    const mark = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', mark);
      api.seen(lastTheirs).then(reload, () => {});
    };
    document.addEventListener('visibilitychange', mark);
    mark();
    return () => document.removeEventListener('visibilitychange', mark);
  }, [api, lastTheirs, reload]);

  return (
    <>
      <div className="grid content-start">
        <div className="chat-head"><h1 className="cab-title">Повідомлення</h1><p className="visit-meta">Відділ турботи Bright. Ваша розмова з Telegram.</p></div>
        {page && !page.open && <div className="px-4 pt-3"><Note icon="clock" title="Зараз ми не працюємо">Відповімо {page.nextOpen}.</Note></div>}
        {live.offline && <div className="px-4 pt-3"><Note tone="attention" icon="wifi-off" title="Немає зв'язку">Нові повідомлення з'являться, коли він відновиться.</Note></div>}
      </div>
      <main className="grid"><div className="chat-feed cab-feed" role="log" aria-label="Розмова">
        {live.error && <Failed title="Не вдалося показати повідомлення" onRetry={live.reload}>Розмова є й у Telegram.</Failed>}
        {!page && !live.error && <Skeleton />}
        {page && !items.length && (
          <div className="cab-card justify-items-center py-8 text-center">
            <span className="mascot mascot-kids" />
            <h2 className="text-h3">Повідомлень ще немає</h2>
            <p className="max-w-read">Напишіть нам у Telegram, і розмова з'явиться тут. Відповідаємо в робочий час: {HOURS}.</p>
            <p className="font-bold">Якщо терміново, телефонуйте</p>
            <a className="btn-secondary" href={tel(data.clinic.phone)}><Icon name="phone" />Подзвонити</a>
          </div>
        )}
        {more && <button type="button" className="btn-secondary btn-sm self-center" onClick={older.run}>{older.busy ? 'Завантажуємо' : older.error ? 'Не вийшло. Спробувати ще раз' : 'Показати давніші'}</button>}
        {items.map((item, i) => <Message key={item.id} item={item} now={now} first={i === 0 || parts(items[i - 1].at).n !== parts(item.at).n} />)}
      </div></main>
      {bot && <div className="cab-composer"><Write className="btn-primary w-full">{page && !items.length ? 'Написати' : 'Відповісти'} в Telegram</Write></div>}
    </>
  );
}
