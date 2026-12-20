import { useLayoutEffect } from 'react';
import { AlertCircle, ArrowDown, Info, MessageCircleOff, Phone, Send, Undo2, UserCheck } from 'lucide-react';
import { REPLY_LIMIT } from '../lib/dialogs.js';
import { UNDO_MS, useNow } from '../lib/hooks.js';

function Hint({ icon: Icon, tone = '', children }) {
  return <p className={`composer-hint ${tone}`}><Icon size={14} aria-hidden="true" className="shrink-0" /><span>{children}</span></p>;
}

function UndoBar({ pending, onCancel }) {
  const now = useNow(250);
  const left = Math.min(UNDO_MS / 1000, Math.max(1, Math.ceil((pending.deadline - now) / 1000)));
  return (
    <div className="composer">
      <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words px-1.5 py-1 text-msg text-ink-soft">{pending.text}</p>
      <div className="undo-bar">
        <Send size={16} aria-hidden="true" className="shrink-0" />
        <span className="min-w-0 flex-1"><span role="status">Надсилаємо</span> <span className="tabular-nums" aria-hidden="true">через {left} с</span></span>
        <button type="button" className="btn-secondary btn-xs" onClick={onCancel}><Undo2 size={16} aria-hidden="true" />Скасувати</button>
      </div>
    </div>
  );
}

export function Composer({ dialog, owner, foreign, draft, pending, error, newSinceDraft, narrow, inputRef, setText, onSend, onCancel, onTake }) {
  const text = draft?.text || '';
  const phone = dialog.patient.phones[0];
  const blank = !text.trim();
  const over = text.length > REPLY_LIMIT;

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
        {error && <Hint icon={AlertCircle} tone="!text-status-error">Відповідь не надіслано: {error}. Текст збережено</Hint>}
        {!error && text && <Hint icon={Info}>Ваш незавершений текст збережено</Hint>}
      </div>
    );
  }

  const send = () => { if (!blank && !over) onSend(text.trim()); };
  let hint = <Hint icon={Info}>Пацієнт бачить підпис «Відділ турботи Bright»</Hint>;
  if (over) hint = <Hint icon={AlertCircle} tone="!text-status-error">Текст задовгий: {text.length} з {REPLY_LIMIT} символів</Hint>;
  else if (error) hint = <Hint icon={AlertCircle} tone="!text-status-error">Не вдалося надіслати: {error}. Текст збережено</Hint>;
  else if (newSinceDraft) hint = <Hint icon={ArrowDown} tone="!text-pink-800">Пацієнт написав, поки ви друкували. Перегляньте перед надсиланням</Hint>;
  else if (dialog.status === 'closed') hint = <Hint icon={Info}>Відповідь знову відкриє розмову й візьме її на вас</Hint>;
  else if (!dialog.assigneeId) hint = <Hint icon={UserCheck}>Відповідь візьме розмову на вас · пацієнт бачить «Відділ турботи Bright»</Hint>;

  return (
    <div className="composer" aria-invalid={Boolean(error) || over}>
      <div aria-live="polite">{hint}</div>
      <textarea
        ref={inputRef} rows={narrow ? 1 : 2} value={text} aria-label="Відповідь пацієнту" placeholder="Напишіть відповідь…" className="focus-visible:!shadow-none"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
          if (e.key === 'Escape') e.currentTarget.blur();
        }}
      />
      <div className="composer-bar justify-end">
        {!narrow && <span className="mr-1 flex items-center gap-1 text-micro text-ink-muted" aria-hidden="true"><span className="kbd">Ctrl</span>+<span className="kbd">Enter</span></span>}
        <button type="button" className="btn-primary btn-xs" disabled={blank || over} onClick={send}>{error ? 'Спробувати ще' : 'Надіслати'}<Send size={16} aria-hidden="true" /></button>
      </div>
    </div>
  );
}
