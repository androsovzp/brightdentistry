import { useEffect, useId, useRef, useState } from 'react';
import {
  Archive, CheckCircle2, Clock, Hourglass, Loader2, MoreHorizontal, RefreshCw, Sparkles, XCircle,
  CalendarClock, CalendarX, PhoneCall, Send,
} from 'lucide-react';
import { initials } from '../lib/dialogs.js';

// Назви — з розділу 8 ТЗ, іконки й кольори — з components-panel.md
const STATUS = {
  new: ['status-new', Sparkles, 'Нове'],
  in_work: ['status-progress', Loader2, 'У роботі'],
  closed: ['status-done', CheckCircle2, 'Закрите'],
  awaiting: ['status-waiting', Hourglass, 'Очікує відповіді'],
  failed: ['status-error', XCircle, 'Не доставлено'],
};
const REMINDER = {
  sent: ['status-done', Send, 'Надіслано'],
  confirm: ['status-success', CheckCircle2, 'Підтверджено', 'Бот:'],
  reschedule: ['status-waiting', CalendarClock, 'Потрібно перенести'],
  cancel: ['status-waiting', CalendarX, 'Запит на скасування'],
  call_me: ['status-waiting', PhoneCall, 'Потрібен дзвінок'],
  no_response: ['status-attention', Clock, 'Без відповіді'],
  failed: ['status-error', XCircle, 'Не доставлено'],
  stale: ['status-attention', RefreshCw, 'Запис змінився'],
};

export function Badge({ def }) {
  const [tone, Icon, label, source] = def;
  return (
    <span className={`status ${tone} shrink-0`}>
      <Icon aria-hidden="true" />
      {source && <span className="status-source">{source}</span>}
      {label}
    </span>
  );
}
export const StatusBadge = ({ status }) => <Badge def={STATUS[status]} />;
export const ReminderBadge = ({ status }) => <Badge def={REMINDER[status]} />;

export const Avatar = ({ name, className = '' }) => <span className={`avatar ${className}`} aria-hidden="true">{initials(name)}</span>;

export function Counter({ value, quiet, label }) {
  if (!value) return null;
  return (
    <span className={`counter ${quiet ? 'counter-quiet' : ''}`}>
      <span aria-hidden="true">{value > 99 ? '99+' : value}</span>
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}

export function IconButton({ icon: Icon, label, className = 'btn-secondary', ...rest }) {
  return (
    <button type="button" className={`${className} btn-xs btn-square shrink-0`} aria-label={label} title={label} {...rest}>
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}

export function EmptyState({ icon: Icon = Archive, title, children, action }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon size={24} aria-hidden="true" /></span>
      <p className="empty-title">{title}</p>
      {children && <p className="max-w-[34ch]">{children}</p>}
      {action}
    </div>
  );
}

// Меню дій «…». items: { label, icon, onSelect, danger, hint, disabled } або 'sep'
export function ActionMenu({ label = 'Ще дії', items }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const id = useId();
  const close = (focus) => {
    setOpen(false);
    if (focus) root.current?.querySelector('button')?.focus();
  };
  useEffect(() => {
    if (!open) return undefined;
    root.current.querySelector('[role=menuitem]:not(:disabled)')?.focus();
    const outside = (e) => { if (!root.current.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const onKeyDown = (e) => {
    if (!open) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(true); }
    if (e.key === 'Tab') setOpen(false);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const all = [...root.current.querySelectorAll('[role=menuitem]:not(:disabled)')];
      const i = all.indexOf(document.activeElement);
      all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
    }
  };
  return (
    <div className="relative shrink-0" ref={root} onKeyDown={onKeyDown}>
      <IconButton icon={MoreHorizontal} label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} />
      {open && (
        <div id={id} role="menu" aria-label={label} className="popover absolute right-0 top-full z-30 mt-1.5 w-[17.5rem]">
          {items.filter(Boolean).map((item, i) => (item === 'sep'
            ? <div key={`sep${i}`} role="separator" className="menu-sep" />
            : (
              <button
                key={item.label} type="button" role="menuitem" disabled={item.disabled}
                className={`menu-item ${item.danger ? 'menu-item-danger' : ''}`}
                onClick={() => { close(true); item.onSelect(); }}
              >
                <item.icon size={18} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0 flex-1">{item.label}</span>
                {item.hint && <span className="text-micro text-ink-muted">{item.hint}</span>}
              </button>
            )))}
        </div>
      )}
    </div>
  );
}

// Вікно на базі <dialog>: на телефоні — нижня панель. Esc і натискання поза вікном закривають.
export function Modal({ title, onClose, children, className = '' }) {
  const ref = useRef(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    const back = document.activeElement;
    if (!d.open) d.showModal();
    return () => { d.close(); back?.focus?.(); };
  }, []);
  return (
    <dialog
      ref={ref} aria-labelledby={id} className={`confirm ${className}`}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onPointerDown={(e) => {
        if (e.target !== ref.current) return;
        const r = ref.current.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose();
      }}
    >
      <h2 id={id} className="text-h3 font-extrabold">{title}</h2>
      {children}
    </dialog>
  );
}

export function Confirm({ title, children, action, danger, onConfirm, onClose }) {
  return (
    <Modal title={title} onClose={onClose}>
      <p className="text-row text-ink-soft">{children}</p>
      <div className="confirm-actions">
        <button type="button" className="btn-secondary btn-xs" onClick={onClose}>Скасувати</button>
        <button type="button" className={`${danger ? 'btn-danger-solid' : 'btn-primary'} btn-xs`} onClick={() => { onClose(); onConfirm(); }}>{action}</button>
      </div>
    </Modal>
  );
}

// Вибір одного варіанта зі списку: працівник, джерело
export function PickDialog({ title, hint, options, current, action, onPick, onClose }) {
  const [value, setValue] = useState(current ?? null);
  return (
    <Modal title={title} onClose={onClose}>
      {hint && <p className="text-row text-ink-soft">{hint}</p>}
      <div role="radiogroup" aria-label={title} className="-mx-1.5 grid max-h-[50dvh] gap-0.5 overflow-y-auto p-1">
        {options.map((o) => (
          <label key={o.value} className={`menu-item cursor-pointer has-[:focus-visible]:shadow-focus ${value === o.value ? 'bg-surface-selected text-pink-800' : ''}`}>
            <input type="radio" name="pick" className="h-4 w-4 shrink-0 accent-pink-600" checked={value === o.value} onChange={() => setValue(o.value)} />
            {o.avatar && <Avatar name={o.label} />}
            <span className="min-w-0 flex-1">{o.label}</span>
            {o.hint && <span className="text-micro text-ink-muted">{o.hint}</span>}
          </label>
        ))}
      </div>
      <div className="confirm-actions">
        <button type="button" className="btn-secondary btn-xs" onClick={onClose}>Скасувати</button>
        <button type="button" className="btn-primary btn-xs" disabled={value === null || value === current} onClick={() => { onClose(); onPick(value); }}>{action}</button>
      </div>
    </Modal>
  );
}

export function Toast({ toast, onClose }) {
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(onClose, toast.action ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [toast, onClose]);
  return (
    <div role="status" aria-live="polite">
      {toast && (
        <div className="toast">
          <span className={`min-w-0 ${toast.action ? '' : 'py-1 pr-2'}`}>{toast.text}</span>
          {toast.action && (
            <button type="button" className="btn-secondary btn-xs" onClick={() => { onClose(); toast.onAction(); }}>{toast.action}</button>
          )}
        </div>
      )}
    </div>
  );
}
