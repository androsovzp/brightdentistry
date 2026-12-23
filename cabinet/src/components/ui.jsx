import { useEffect, useId, useRef } from 'react';
import {
  Calendar, CalendarCheck, CalendarClock, CalendarOff, CalendarPlus, CalendarX, Check, ChevronLeft, ChevronRight, ChevronsUpDown, Clock, Download,
  FileText, Home, Hourglass, Image, Info, Loader2, Lock, LogOut, MapPin, MessageCircle, Mic, Monitor, Music, Paperclip, Phone, RefreshCw, Send,
  Smartphone, User, UserCheck, UserPlus, Video, WifiOff, X, XCircle,
} from 'lucide-react';
import { openOutside } from '../auth/telegram.js';
import { leaf } from '../lib/time.js';
import { STATUS } from '../lib/visits.js';

const ICONS = {
  calendar: Calendar, 'calendar-check': CalendarCheck, 'calendar-clock': CalendarClock, 'calendar-off': CalendarOff, 'calendar-plus': CalendarPlus,
  'calendar-x': CalendarX, check: Check, 'chevron-left': ChevronLeft, 'chevron-right': ChevronRight, 'chevrons-up-down': ChevronsUpDown, clock: Clock,
  download: Download, file: FileText, home: Home, hourglass: Hourglass, image: Image, info: Info, 'loader-2': Loader2, lock: Lock, 'log-out': LogOut,
  'map-pin': MapPin, 'message-circle': MessageCircle, mic: Mic, monitor: Monitor, music: Music, paperclip: Paperclip, phone: Phone, 'refresh-cw': RefreshCw,
  send: Send, smartphone: Smartphone, user: User, 'user-check': UserCheck, 'user-plus': UserPlus, video: Video, 'wifi-off': WifiOff, x: X, 'x-circle': XCircle,
};
export function Icon({ name, className = 'h-5 w-5' }) {
  const Svg = ICONS[name];
  return <Svg aria-hidden="true" className={`shrink-0 ${className}`} />;
}

// Посилання на інший сайт чи в Telegram
export const Out = ({ children, ...rest }) => <a target="_blank" rel="noreferrer" onClick={openOutside} {...rest}>{children}</a>;

export function Status({ value, def = STATUS[value] }) {
  const [tone, icon, text] = def;
  return <span className={`status ${tone}`}><Icon name={icon} className={icon === 'loader-2' ? 'animate-spin' : ''} />{text}</span>;
}

export function Leaf({ at, small, quiet }) {
  const l = leaf(at, small);
  return <span className={`leaf ${small ? 'leaf-sm' : ''} ${quiet ? 'leaf-quiet' : ''}`} aria-hidden="true"><b>{l.day}</b><strong>{l.num}</strong><span>{l.month}</span></span>;
}

const TONE = { info: 'cab-note-info', success: 'cab-note-success', attention: 'cab-note-attention', error: 'cab-note-error' }; // назви повністю: Tailwind шукає їх у коді
export function Note({ tone, icon, title, children, action, ...rest }) {
  return (
    <div className={`cab-note ${TONE[tone] || ''}`} role={tone === 'error' ? 'alert' : 'status'} {...rest}>
      <Icon name={icon} />
      <div className="grid min-w-0 justify-items-start gap-1">
        <b>{title}</b>
        {children && <p>{children}</p>}
        {action && <div className="mt-2 flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  );
}

export function Busy({ busy, children, icon, busyText = 'Надсилаємо', className = 'btn-primary', ...rest }) {
  return (
    <button type="button" className={className} aria-disabled={busy || undefined} {...rest}>
      {busy ? <span className="spinner spinner-pink" aria-hidden="true" /> : icon && <Icon name={icon} />}
      {busy ? busyText : children}
    </button>
  );
}

// Вікно знизу на телефоні й посередині на комп'ютері. Esc і натискання поза вікном закривають.
export function Sheet({ title, onClose, children }) {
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
      ref={ref} className="cab-sheet" aria-labelledby={id}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onPointerDown={(e) => {
        if (e.target !== ref.current) return;
        const r = ref.current.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose();
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <h2 id={id} className="text-h2-m">{title}</h2>
        <button type="button" className="btn-icon shrink-0" onClick={onClose} aria-label="Закрити"><Icon name="x" /></button>
      </div>
      {children}
    </dialog>
  );
}

// Вибір одного. optional — повторне натискання знімає вибір. Стрілки переходять між варіантами, як у звичайних перемикачах.
export function Radios({ label, options, value, onChange, optional, className = 'pick-grid-wide', pick = '' }) {
  const root = useRef(null);
  const at = Math.max(0, options.findIndex((o) => o.value === value));
  const onKeyDown = (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...root.current.children];
    const next = (all.indexOf(document.activeElement) + step + all.length) % all.length;
    all[next].focus();
    onChange(options[next].value);
  };
  return (
    <div ref={root} role="radiogroup" aria-label={label} className={className} onKeyDown={onKeyDown}>
      {options.map((o, i) => (
        <button
          key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} tabIndex={i === at ? 0 : -1} className={`pick ${pick}`}
          onClick={() => onChange(optional && o.value === value ? null : o.value)}
        >
          <Icon name="check" className="" /><span>{o.label}{o.hint && <small>{o.hint}</small>}</span>
        </button>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, children, label }) {
  return <button type="button" className="pick" aria-pressed={on} aria-label={label} onClick={() => onChange(!on)}><Icon name="check" className="" /><span>{children}</span></button>;
}

export function Skeleton() {
  return (
    <div className="cab-stack" role="status">
      <span className="sr-only">Завантажуємо</span>
      {[0, 1].map((i) => (
        <div key={i} className="cab-card">
          <div className="skeleton skeleton-shimmer w-1/3" /><div className="skeleton skeleton-shimmer !h-6 w-2/3" /><div className="skeleton skeleton-shimmer w-1/2" />
        </div>
      ))}
    </div>
  );
}
