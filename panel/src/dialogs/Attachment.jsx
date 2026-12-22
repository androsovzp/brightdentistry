import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Download, FileText, Image, Loader2, Mic, Music, Paperclip, Play, Video } from 'lucide-react';
import { IconButton, Modal } from '../components/ui.jsx';
import { formatDuration, formatSize, mediaLabel } from '../lib/dialogs.js';
import { useMediaUrl } from '../lib/hooks.js';
import { fileStamp } from '../lib/time.js';

const ICON = { photo: Image, document: FileText, voice: Mic, audio: Music, video: Video, video_note: Video };
const EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'video/mp4': 'mp4', 'video/webm': 'webm',
};
const BOX = { w: 260, h: 320 }; // найбільший розмір зображення у стрічці

// Фото й відео займають своє місце ще до завантаження: стрічка не стрибає
function boxStyle({ w, h }) {
  if (!w || !h) return { width: BOX.w, aspectRatio: '4 / 3' };
  const scale = Math.min(BOX.w / w, BOX.h / h, 1);
  return { width: Math.max(96, Math.round(w * scale)), aspectRatio: `${w} / ${h}`, maxHeight: BOX.h };
}

function useDownload(api, item) {
  const [state, setState] = useState({});
  const start = async () => {
    setState({ busy: true });
    try {
      const url = URL.createObjectURL(await api.media(item.id, 'file'));
      const { name, mime } = item.media;
      Object.assign(document.createElement('a'), {
        href: url, download: name || `${mediaLabel(item.media)} ${fileStamp(item.at)}${EXT[mime] ? `.${EXT[mime]}` : ''}`,
      }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setState({});
    } catch (e) {
      setState({ error: e.message });
    }
  };
  return { ...state, start };
}

const Problem = ({ children }) => (
  <p role="status" className="flex items-center gap-1 text-small font-bold text-status-error"><AlertCircle size={14} aria-hidden="true" className="shrink-0" />{children}</p>
);

function Viewer({ api, item, onClose }) {
  const { media, id } = item;
  const { url, error } = useMediaUrl(useCallback(() => api.media(id, 'file'), [api, id]));
  const [broken, setBroken] = useState(false);
  const save = useDownload(api, item);
  const label = media.name || mediaLabel(media);
  const problem = error ? `Не вдалося відкрити: ${error}` : broken && 'Браузер не показує цей формат. Завантажте файл';
  return (
    <Modal title={label} onClose={onClose} className="viewer">
      <div className="grid min-h-48 place-items-center overflow-hidden rounded-field bg-surface-app">
        {!url && !error && <Loader2 size={28} className="animate-spin text-ink-muted" aria-label="Завантаження" />}
        {problem && <Problem>{problem}</Problem>}
        {url && !broken && (media.type === 'photo'
          ? <img src={url} alt={label} className="max-h-[70dvh] max-w-full object-contain" onError={() => setBroken(true)} />
          // eslint-disable-next-line jsx-a11y/media-has-caption
          : <video src={url} controls autoPlay playsInline className="max-h-[70dvh] max-w-full" onError={() => setBroken(true)} />)}
      </div>
      {save.error && <Problem>Не вдалося завантажити: {save.error}</Problem>}
      <div className="confirm-actions">
        <button type="button" className="btn-secondary btn-xs" onClick={save.start} disabled={save.busy}><Download size={16} aria-hidden="true" />Завантажити</button>
        <button type="button" className="btn-primary btn-xs" onClick={onClose}>Закрити</button>
      </div>
    </Modal>
  );
}

function Picture({ api, item, part, onOpen }) {
  const { media, id } = item;
  const box = useRef(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); io.disconnect(); } }, { root: box.current.closest('[role=log]'), rootMargin: '600px 0px' }); // трохи наперед, поки гортають
    io.observe(box.current);
    return () => io.disconnect();
  }, []);
  const load = useCallback(() => api.media(id, part), [api, id, part]);
  const { url, error } = useMediaUrl(near ? load : null);
  const label = media.name || mediaLabel(media);
  const inside = url
    ? <img src={url} alt="" className="h-full w-full object-cover" />
    : <span className="grid h-full place-items-center gap-1 p-2 text-micro text-ink-muted">{error ? 'Не завантажилося' : <span className="skeleton !h-full w-full" />}</span>;
  if (!onOpen) return <span ref={box} role="img" aria-label={label} className="media-box !border-0 !bg-transparent" style={boxStyle(media)}>{inside}</span>;
  return (
    <button ref={box} type="button" className="media-box" style={boxStyle(media)} onClick={onOpen} aria-label={`Відкрити: ${label}`}>
      {inside}
      {media.type !== 'photo' && <span className="media-play"><Play size={22} aria-hidden="true" /></span>}
      {media.duration > 0 && <span className="media-time">{formatDuration(media.duration)}</span>}
    </button>
  );
}

function Row({ item, note, off, children }) {
  const { media } = item;
  const Icon = ICON[media.type] || Paperclip;
  return (
    <div className={`attachment max-w-full ${off ? 'attachment-off' : ''}`}>
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-field bg-surface-app text-ink-soft"><Icon size={20} aria-hidden="true" /></span>
      <span className="grid min-w-0 flex-1"><b className="truncate" title={media.name}>{media.name || mediaLabel(media)}</b><span className="text-micro text-ink-muted">{note}</span></span>
      {children}
    </div>
  );
}

function Audio({ api, item, note }) {
  const { id } = item;
  const [on, setOn] = useState(false);
  const [broken, setBroken] = useState(false);
  const load = useCallback(() => api.media(id, 'file'), [api, id]);
  const { url, error, loading } = useMediaUrl(on ? load : null);
  const save = useDownload(api, item);
  return (
    <div className="grid gap-1">
      <Row item={item} note={note}>
        {!url && <IconButton icon={loading ? Loader2 : Play} label="Прослухати" disabled={loading} onClick={() => { setOn(false); requestAnimationFrame(() => setOn(true)); }} />}
        <IconButton icon={Download} label="Завантажити" className="btn-ghost" disabled={save.busy} onClick={save.start} />
      </Row>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      {url && !broken && <audio src={url} controls autoPlay className="h-10 w-[16.25rem] max-w-full" onError={() => setBroken(true)} />}
      {broken && <Problem>Браузер не відтворює цей формат. Завантажте файл</Problem>}
      {(error || save.error) && <Problem>Не вдалося: {error || save.error}</Problem>}
    </div>
  );
}

function File({ api, item, note }) {
  const save = useDownload(api, item);
  return (
    <div className="grid gap-1">
      <Row item={item} note={note}>
        <IconButton icon={save.busy ? Loader2 : Download} label="Завантажити" disabled={save.busy} onClick={save.start} />
      </Row>
      {save.error && <Problem>Не вдалося завантажити: {save.error}</Problem>}
    </div>
  );
}

export function Attachment({ api, item }) {
  const { media, dir } = item;
  const [open, setOpen] = useState(false);
  const note = [media.duration > 0 && formatDuration(media.duration), formatSize(media.size)].filter(Boolean).join(' · ');

  let body;
  if (media.why === 'big') body = <Row item={item} off note={`${note} · завелике для перегляду тут`} />;
  // Старе повідомлення без опису файлу або відповідь, яка ще не дійшла до Telegram
  else if (media.why) body = <Row item={item} off={dir === 'in'} note={dir === 'in' ? 'Відкрити можна в боті' : note} />;
  else if (media.type === 'sticker') body = media.mime?.startsWith('image/') ? <Picture api={api} item={item} part="file" /> : media.thumb ? <Picture api={api} item={item} part="thumb" /> : <Row item={item} note="" />;
  else if (media.type === 'photo' || (media.type.startsWith('video') && media.thumb)) body = <Picture api={api} item={item} part="thumb" onOpen={() => setOpen(true)} />;
  else if (media.type === 'voice' || media.type === 'audio') body = <Audio api={api} item={item} note={note} />;
  else body = <File api={api} item={item} note={note} />;

  return (
    <div className="mb-1 max-w-full">
      {body}
      {open && <Viewer api={api} item={item} onClose={() => setOpen(false)} />}
    </div>
  );
}
