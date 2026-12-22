import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowDown, FileText, Info, Loader2, MessageCircleOff, Paperclip, Phone, Send, Undo2, UserCheck, X } from 'lucide-react';
import { IconButton } from '../components/ui.jsx';
import { CAPTION_LIMIT, formatSize, REPLY_LIMIT } from '../lib/dialogs.js';
import { UNDO_MS, useNow } from '../lib/hooks.js';

function Hint({ icon: Icon, tone = '', children }) {
  return <p className={`composer-hint ${tone}`}><Icon size={14} aria-hidden="true" className="shrink-0" /><span>{children}</span></p>;
}

function FileChip({ file, onRemove }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return undefined;
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return (
    <li className="file-chip">
      {url ? <img src={url} alt="" /> : <span className="grid h-9 w-9 shrink-0 place-items-center text-ink-soft"><FileText size={18} aria-hidden="true" /></span>}
      <span className="grid min-w-0 flex-1 pr-1.5"><b className="max-w-40 truncate" title={file.name}>{file.name}</b><span className="text-micro text-ink-muted">{formatSize(file.size)}</span></span>
      {onRemove && <IconButton icon={X} label={`Прибрати ${file.name}`} className="btn-ghost" onClick={onRemove} />}
    </li>
  );
}

function Files({ files, onDetach }) {
  if (!files.length) return null;
  return (
    <ul aria-label="Прикріплені файли" className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
      {files.map((file, i) => <FileChip key={`${i}-${file.name}-${file.lastModified}`} file={file} onRemove={onDetach && (() => onDetach(file))} />)}
    </ul>
  );
}

function UndoBar({ pending, onCancel }) {
  const now = useNow(250);
  const left = Math.min(UNDO_MS / 1000, Math.max(1, Math.ceil((pending.deadline - now) / 1000)));
  return (
    <div className="composer">
      <Files files={pending.files} />
      {pending.text && <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words px-1.5 py-1 text-msg text-ink-soft">{pending.text}</p>}
      {pending.sending ? (
        <div className="undo-bar min-h-control" role="status"><Loader2 size={16} aria-hidden="true" className="shrink-0 animate-spin" />{pending.files.length ? 'Надсилаємо файли. Не закривайте вкладку' : 'Надсилаємо'}</div>
      ) : <div className="undo-bar">
        <Send size={16} aria-hidden="true" className="shrink-0" />
        <span className="min-w-0 flex-1"><span role="status">Надсилаємо</span> <span className="tabular-nums" aria-hidden="true">через {left} с</span></span>
        <button type="button" className="btn-secondary btn-xs" onClick={onCancel}><Undo2 size={16} aria-hidden="true" />Скасувати</button>
      </div>}
    </div>
  );
}

export function Composer({ dialog, owner, foreign, draft, files, rejected, pending, error, newSinceDraft, narrow, inputRef, setText, onAttach, onDetach, onSend, onCancel, onTake }) {
  const text = draft?.text || '';
  const phone = dialog.patient.phones[0];
  const picker = useRef(null);
  const blank = !text.trim() && !files.length;
  const over = text.length > REPLY_LIMIT;
  const kept = files.length ? 'Ненадіслане збережено' : 'Текст збережено';

  // Поле росте разом із текстом, приблизно до 8 рядків (на телефоні — до 5)
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, narrow ? 120 : 184)}px`;
  }, [text, pending, narrow, inputRef]);

  if (pending) {
    return <UndoBar pending={pending} onCancel={() => { onCancel(); requestAnimationFrame(() => inputRef.current?.focus()); }} />;
  }
  if (dialog.patient.blocked) {
    return (
      <div className="composer composer-off">
        <p className="flex items-center gap-2 p-1.5 text-row-strong text-ink-soft"><MessageCircleOff size={18} aria-hidden="true" className="shrink-0" />Пацієнт заблокував бота. Писати не можна.</p>
        {phone && <div className="composer-bar justify-end"><a className="btn-primary btn-xs" href={`tel:${phone.replace(/\s/g, '')}`}><Phone size={16} aria-hidden="true" />{phone}</a></div>}
      </div>
    );
  }
  if (foreign) {
    return (
      <div className="composer composer-off">
        <div className="composer-bar">
          <p className="min-w-0 flex-1 basis-48 p-1.5 text-row text-ink-soft">Розмову веде <b>{owner.name}</b>. Щоб відповісти, візьміть її собі.</p>
          <button type="button" className="btn-secondary btn-xs" onClick={onTake}><UserCheck size={16} aria-hidden="true" />Взяти собі</button>
        </div>
        {error && <Hint icon={AlertCircle} tone="!text-status-error">Відповідь не надіслано: {error}. {kept}</Hint>}
        {!error && text && <Hint icon={Info}>Ваш незавершений текст збережено</Hint>}
      </div>
    );
  }

  const send = () => { if (!blank && !over) onSend(text.trim()); };
  let hint = <Hint icon={Info}>Пацієнт бачить підпис «Відділ турботи Bright»</Hint>;
  if (over) hint = <Hint icon={AlertCircle} tone="!text-status-error">Текст задовгий: {text.length} з {REPLY_LIMIT} символів</Hint>;
  else if (error) hint = <Hint icon={AlertCircle} tone="!text-status-error">Не вдалося надіслати: {error}. {kept}</Hint>;
  else if (rejected) hint = <Hint icon={AlertCircle} tone="!text-status-error">{rejected}</Hint>;
  else if (newSinceDraft) hint = <Hint icon={ArrowDown} tone="!text-pink-800">Пацієнт написав, поки ви друкували. Перегляньте перед надсиланням</Hint>;
  else if (files.length && text.trim().length > CAPTION_LIMIT) hint = <Hint icon={Info}>Текст довгий, тож прийде окремим повідомленням перед файлами</Hint>;
  else if (dialog.status === 'closed') hint = <Hint icon={Info}>Відповідь знову відкриє розмову й візьме її на вас</Hint>;
  else if (!dialog.assigneeId) hint = <Hint icon={UserCheck}>Відповідь візьме розмову на вас · пацієнт бачить «Відділ турботи Bright»</Hint>;

  return (
    <div className="composer" aria-invalid={Boolean(error) || over}>
      <div aria-live="polite">{hint}</div>
      <Files files={files} onDetach={onDetach} />
      <textarea
        ref={inputRef} rows={narrow ? 1 : 2} value={text} aria-label="Відповідь пацієнту" placeholder="Напишіть відповідь…" className="focus-visible:!shadow-none"
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          // Знімок екрана чи файл із буфера; звичайний текст вставляється як завжди
          if (e.clipboardData.files.length && !e.clipboardData.types.includes('text/plain')) { e.preventDefault(); onAttach(e.clipboardData.files); }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
          if (e.key === 'Escape') e.currentTarget.blur();
        }}
      />
      <div className="composer-bar justify-end">
        <input ref={picker} type="file" multiple hidden onChange={(e) => { onAttach(e.target.files); e.target.value = ''; inputRef.current?.focus(); }} />
        <IconButton icon={Paperclip} label="Прикріпити файли" className="btn-ghost mr-auto" onClick={() => picker.current.click()} />
        {!narrow && <span className="mr-1 flex items-center gap-1 text-micro text-ink-muted" aria-hidden="true"><span className="kbd">Ctrl</span>+<span className="kbd">Enter</span></span>}
        <button type="button" className="btn-primary btn-xs" disabled={blank || over} onClick={send}>{error ? 'Спробувати ще' : 'Надіслати'}<Send size={16} aria-hidden="true" /></button>
      </div>
    </div>
  );
}
