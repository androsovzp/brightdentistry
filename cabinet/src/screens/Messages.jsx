import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Attachment, FileRow } from '../components/Attachment.jsx';
import { Failed } from '../components/Common.jsx';
import { Icon, Note, Skeleton, Status } from '../components/ui.jsx';
import { useCab } from '../lib/cab.js';
import { HOURS, tel } from '../lib/clinic.js';
import { FILE_LIMIT, size, split, TEXT_LIMIT } from '../lib/files.js';
import { useAction, useLive } from '../lib/hooks.js';
import { dayLabel, parts, time } from '../lib/time.js';

const STATE = {
  sending: ['status-progress', 'loader-2', 'Надсилається'],
  sent: ['status-success', 'check', 'Надіслано'],
  failed: ['status-error', 'x-circle', 'Не надіслано'],
};
const WHY = {
  big: 'Файл завеликий. Можна надіслати до 50 МБ.',
  telegram: 'Telegram не прийняв файл. Перевірте, чи не заблоковано бота.',
};

function Message({ item, now, first, status, children }) {
  return (
    <>
      {first && <p className="day-sep">{dayLabel(item.at, now)}</p>}
      <div className={`msg ${item.mine ? 'msg-team' : 'msg-patient'} ${status === 'failed' ? 'msg-failed' : ''}`}>
        {!item.mine && <p className="msg-author">Відділ турботи Bright</p>}
        {item.mine && <span className="sr-only">Ви:</span>}
        {children}
        {item.text && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.text}</p>}
        <p className="msg-meta">{time(item.at)}{item.mine && <Status def={STATE[status || 'sent']} />}</p>
      </div>
    </>
  );
}

// Повідомлення, які ще не дійшли до сервера. Кожне має власний ключ: повтор не створить другого.
function useOutbox(send, reload) {
  const [items, setItems] = useState([]);
  const queue = useRef(Promise.resolve());
  const patch = (key, p) => setItems((all) => all.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const drop = useCallback((key) => setItems((all) => all.filter((x) => x.key !== key)), []);
  const push = useCallback((item) => {
    patch(item.key, { status: 'sending', why: '' });
    queue.current = queue.current.then(async () => {
      try {
        await send(item);
        await reload();
        drop(item.key);
      } catch (e) {
        patch(item.key, { status: 'failed', why: WHY[e.code] || '' });
      }
    });
  }, [send, reload, drop]);
  const add = useCallback((messages) => {
    const next = messages.map((m) => ({ ...m, key: crypto.randomUUID(), at: Date.now(), mine: true, status: 'sending', why: '' }));
    setItems((all) => [...all, ...next]);
    next.forEach(push);
  }, [push]);
  // Закриття вкладки під час надсилання загубило б повідомлення: браузер перепитає
  const busy = items.some((x) => x.status === 'sending');
  useEffect(() => {
    if (!busy) return undefined;
    const ask = (e) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [busy]);
  return { items, add, retry: push, drop };
}

function Composer({ draft, setDraft, onSend }) {
  const picker = useRef(null);
  const field = useRef(null);
  const [problem, setProblem] = useState('');
  const { text, files } = draft;
  const long = text.length > TEXT_LIMIT;
  const empty = !text.trim() && !files.length;
  useLayoutEffect(() => {
    field.current.style.height = 'auto';
    field.current.style.height = `${Math.min(field.current.scrollHeight, 144)}px`;
  }, [text]);
  const attach = (list) => {
    const all = [...list];
    const ok = all.filter((f) => f.size > 0 && f.size <= FILE_LIMIT);
    setProblem(ok.length < all.length ? 'Файл порожній або більший за 50 МБ.' : '');
    setDraft({ text, files: [...files, ...ok].slice(0, 10) });
  };
  return (
    <div className="cab-composer">
      <form className="composer" aria-invalid={long || undefined} onSubmit={(e) => { e.preventDefault(); if (!empty && !long) { onSend(text.trim(), files); setProblem(''); field.current.focus(); } }}>
        {files.length > 0 && (
          <ul className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto" aria-label="Додані файли">
            {files.map((f, i) => (
              <li key={`${f.name}${i}`} className="file-chip"><span className="grid min-w-0 flex-1 pl-2"><b className="max-w-40 truncate">{f.name}</b><span className="text-micro text-ink-soft">{size(f.size)}</span></span>
                <button type="button" className="grid h-tap w-tap place-items-center" aria-label={`Прибрати ${f.name}`} onClick={() => setDraft({ text, files: files.filter((x) => x !== f) })}><Icon name="x" /></button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={field} rows={1} value={text} aria-label="Повідомлення" placeholder="Напишіть повідомлення" className="focus-visible:!shadow-none"
          onChange={(e) => setDraft({ text: e.target.value, files })}
          onPaste={(e) => { if (e.clipboardData.files.length && !e.clipboardData.types.includes('text/plain')) { e.preventDefault(); attach(e.clipboardData.files); } }}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.currentTarget.form.requestSubmit(); } }}
        />
        {(problem || long) && <p className="field-error !mt-0 px-1.5" role="alert">{long ? `Текст задовгий: ${text.length} з ${TEXT_LIMIT} символів.` : problem}</p>}
        <div className="composer-bar">
          <input ref={picker} type="file" multiple hidden onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
          <button type="button" className="btn-icon" aria-label="Додати фото або документ" onClick={() => picker.current.click()}><Icon name="paperclip" /></button>
          <button type="submit" className="btn-primary btn-sm ml-auto" disabled={empty || long}><Icon name="send" />Надіслати</button>
        </div>
      </form>
    </div>
  );
}

const nearEnd = () => document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 160;

export function Messages({ draft, setDraft }) {
  const { api, data, now, reload } = useCab();
  const live = useLive(api.messages, 10_000);
  const [old, setOld] = useState({ items: [], more: null });
  const outbox = useOutbox(api.sendMessage, live.reload);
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
  useLayoutEffect(() => { if (stick.current) window.scrollTo(0, document.documentElement.scrollHeight); }, [lastId, outbox.items.length, draft.files.length]);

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

  const all = [...items, ...outbox.items];
  return (
    <>
      <div className="grid content-start">
        <div className="chat-head"><h1 className="cab-title">Повідомлення</h1><p className="visit-meta">Відділ турботи Bright. Та сама розмова, що в Telegram.</p></div>
        {page && !page.open && <div className="px-4 pt-3"><Note icon="clock" title="Зараз ми не працюємо">Відповімо {page.nextOpen}.</Note></div>}
        {live.offline && <div className="px-4 pt-3"><Note tone="attention" icon="wifi-off" title="Немає зв'язку">Нові повідомлення з'являться, коли він відновиться.</Note></div>}
      </div>
      <main className="grid"><div className="chat-feed cab-feed" role="log" aria-label="Розмова">
        {live.error && <Failed title="Не вдалося показати повідомлення" onRetry={live.reload}>Розмова є й у Telegram.</Failed>}
        {!page && !live.error && <Skeleton />}
        {page && !all.length && (
          <div className="cab-card justify-items-center py-8 text-center">
            <span className="mascot mascot-kids" />
            <h2 className="text-h3">Напишіть нам</h2>
            <p className="max-w-read">Відповідаємо в робочий час: {HOURS}.</p>
            <p className="font-bold">Якщо терміново, телефонуйте</p>
            <a className="btn-secondary" href={tel(data.clinic.phone)}><Icon name="phone" />Подзвонити</a>
          </div>
        )}
        {more && <button type="button" className="btn-secondary btn-sm self-center" onClick={older.run}>{older.busy ? 'Завантажуємо' : older.error ? 'Не вийшло. Спробувати ще раз' : 'Показати давніші'}</button>}
        {all.map((item, i) => {
          const first = i === 0 || parts(all[i - 1].at).n !== parts(item.at).n;
          if (!item.key) return <Message key={item.id} item={item} now={now} first={first}>{item.media && <Attachment item={item} />}</Message>;
          return (
            <div key={item.key} className="contents">
              <Message item={item} now={now} first={first} status={item.status}>
                {item.file && <FileRow media={{ type: 'document', name: item.file.name }} note={size(item.file.size)} />}
              </Message>
              {item.status === 'failed' && (
                <div className="grid justify-items-end gap-2 self-end">
                  {item.why && <p className="text-small font-bold text-status-error" role="alert">{item.why}</p>}
                  <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" className="btn-secondary btn-sm" onClick={() => outbox.drop(item.key)}>Прибрати</button>
                    <button type="button" className="btn-secondary btn-sm" onClick={() => outbox.retry(item)}><Icon name="refresh-cw" />Надіслати ще раз</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div></main>
      <Composer
        draft={draft} setDraft={setDraft}
        onSend={(text, files) => { stick.current = true; outbox.add(split(text, files)); setDraft({ text: '', files: [] }); }}
      />
    </>
  );
}
