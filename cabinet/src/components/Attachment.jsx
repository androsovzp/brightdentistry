import { useCallback, useEffect, useRef, useState } from 'react';
import { useCab } from '../lib/cab.js';
import { duration, label, size } from '../lib/files.js';
import { useAction, useMediaUrl } from '../lib/hooks.js';
import { Icon, Sheet } from './ui.jsx';

const ICON = { photo: 'image', voice: 'mic', audio: 'music', video: 'video', video_note: 'video' };
const BOX = { w: 260, h: 320 };

// Фото займає своє місце ще до завантаження: розмова не стрибає
function box({ w, h }) {
  if (!w || !h) return { width: BOX.w, aspectRatio: '4 / 3' };
  const k = Math.min(BOX.w / w, BOX.h / h, 1);
  return { width: Math.max(96, Math.round(w * k)), aspectRatio: `${w} / ${h}`, maxHeight: BOX.h };
}

export function FileRow({ media, note, off, children }) {
  return (
    <div className={`attachment max-w-full ${off ? 'attachment-off' : ''}`}>
      <Icon name={ICON[media.type] || 'file'} />
      <span className="min-w-0 flex-1"><b className="block truncate">{label(media)}</b>{note}</span>
      {children}
    </div>
  );
}

function Viewer({ item, onClose }) {
  const { api } = useCab();
  const { url, error } = useMediaUrl(useCallback(() => api.media(item.id, 'file'), [api, item.id]));
  return (
    <Sheet title={label(item.media)} onClose={onClose}>
      <div className="grid min-h-48 place-items-center overflow-hidden rounded-field bg-surface-app">
        {url ? <img src={url} alt={label(item.media)} className="max-h-[65dvh] max-w-full object-contain" /> : error ? <p className="p-4 text-sm font-bold">Фото не завантажилося. Відкрийте його в Telegram.</p> : <span className="spinner spinner-pink" role="status" aria-label="Завантажуємо" />}
      </div>
    </Sheet>
  );
}

function Photo({ item }) {
  const { api } = useCab();
  const ref = useRef(null);
  const [near, setNear] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); io.disconnect(); } }, { rootMargin: '600px 0px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  const load = useCallback(() => api.media(item.id, 'thumb'), [api, item.id]);
  const { url, error } = useMediaUrl(near ? load : null);
  return (
    <>
      <button ref={ref} type="button" className="media-box" style={box(item.media)} onClick={() => setOpen(true)} aria-label={`Відкрити: ${label(item.media)}`}>
        {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : error ? <span className="grid h-full place-items-center p-2 text-micro text-ink-soft">Не завантажилося</span> : <span className="skeleton block !h-full w-full" />}
      </button>
      {open && <Viewer item={item} onClose={() => setOpen(false)} />}
    </>
  );
}

function File({ item, note }) {
  const { api } = useCab();
  const save = useAction(async () => {
    const url = URL.createObjectURL(await api.media(item.id, 'file'));
    Object.assign(document.createElement('a'), { href: url, download: label(item.media) }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
  return (
    <>
      <FileRow media={item.media} note={note}>
        <button type="button" className="btn-icon shrink-0" aria-label={`Завантажити: ${label(item.media)}`} onClick={save.run}>
          {save.busy ? <span className="spinner spinner-pink" aria-hidden="true" /> : <Icon name="download" />}
        </button>
      </FileRow>
      {save.error && <p className="field-error" role="alert">Файл не завантажився. Відкрийте його в Telegram.</p>}
    </>
  );
}

function Voice({ item, note }) {
  const { api } = useCab();
  const [on, setOn] = useState(false);
  const load = useCallback(() => api.media(item.id, 'file'), [api, item.id]);
  const { url, error } = useMediaUrl(on ? load : null);
  if (url) return <audio src={url} controls autoPlay className="h-11 w-[16.25rem] max-w-full" />;
  return <FileRow media={item.media} note={error ? 'Відкрийте в Telegram' : note}>{!error && <button type="button" className="btn-secondary btn-sm shrink-0" onClick={() => setOn(true)}>{on ? 'Хвилинку' : 'Слухати'}</button>}</FileRow>;
}

export function Attachment({ item }) {
  const { media } = item;
  const note = [media.duration > 0 && duration(media.duration), size(media.size)].filter(Boolean).join(' · ');
  if (media.type === 'sticker') return <FileRow media={media} note="Видно в Telegram" />;
  if (media.why) return <FileRow media={media} note={media.why === 'big' ? `${note} · відкрийте в Telegram` : 'Відкрийте в Telegram'} off />;
  if (media.type === 'photo') return <Photo item={item} />;
  if (media.type === 'voice' || media.type === 'audio') return <Voice item={item} note={note} />;
  return <File item={item} note={note} />;
}
