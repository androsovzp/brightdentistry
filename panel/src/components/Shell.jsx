import { useState } from 'react';
import {
  AlertTriangle, BarChart3, ClipboardList, FileText, FlaskConical, Keyboard, Link, Lock, Menu, MessageCircle,
  LogOut, PanelLeftClose, PanelLeftOpen, Phone, RefreshCw, Settings, ShieldCheck, ShoppingBag, Users, WifiOff,
} from 'lucide-react';
import logo from '../assets/logo.svg';
import { plural } from '../lib/plural.js';
import { formatTime } from '../lib/time.js';
import { shortName } from '../lib/dialogs.js';
import { Avatar, Counter, Modal } from './ui.jsx';

// head — лише для головного адміністратора; texts — ще й для працівника з дозволом на тексти
export const SECTIONS = [
  { id: 'dialogs', label: 'Діалоги', icon: MessageCircle },
  { id: 'calls', label: 'Дзвінки', icon: Phone },
  { id: 'patients', label: 'Пацієнти', icon: Users, group: 'Пацієнти' },
  { id: 'surveys', label: 'Анкети', icon: ClipboardList },
  { id: 'stats', label: 'Статистика', icon: BarChart3, group: 'Огляд', access: 'head' },
  { id: 'sources', label: 'Джерела', icon: Link },
  { id: 'texts', label: 'Тексти бота', icon: FileText, access: 'texts' },
  { id: 'orders', label: 'Замовлення', icon: ShoppingBag },
  { id: 'audit', label: 'Журнал доступу', icon: ShieldCheck, access: 'head' },
  { id: 'settings', label: 'Налаштування', icon: Settings, access: 'head' },
];
const MOBILE = SECTIONS.slice(0, 4);

// Для читача екрана: що означає число біля розділу
const counterLabel = (id, n) => (id === 'calls'
  ? `: стільки пацієнтів чекають дзвінка на завтра`
  : id === 'patients'
    ? `: стільки запитів на прив'язку картки чекають`
    : `, ${plural(n, 'чекає', 'чекають', 'чекають')} на відповідь`);

export function canOpen(section, role, canEditTexts) {
  if (!section.access || role === 'head') return true;
  return section.access === 'texts' && canEditTexts;
}

const ROLE = { admin: 'Адміністратор', head: 'Головний адміністратор' };
const LOCKED = 'Лише для головного адміністратора';

function NavLink({ section, current, counts, allowed, onNavigate }) {
  const Icon = section.icon;
  const n = counts[section.id];
  const common = { className: 'nav-item', title: allowed ? section.label : `${section.label}. ${LOCKED}` };
  const body = (
    <>
      <Icon size={20} aria-hidden="true" className="shrink-0" />
      <span className="nav-label">{section.label}</span>
      {allowed && <Counter value={n} label={counterLabel(section.id, n)} />}
      {!allowed && <Lock size={14} aria-hidden="true" className="nav-label ml-auto shrink-0" />}
    </>
  );
  if (!allowed) return <span {...common} role="link" aria-disabled="true">{body}</span>;
  return (
    <a {...common} href={`#/${section.id}`} aria-current={current === section.id ? 'page' : undefined} onClick={onNavigate}>{body}</a>
  );
}

function Density({ density, setDensity }) {
  const options = [['auto', 'Автоматично'], ['compact', 'Компактно'], ['touch', 'Для дотику']];
  return (
    <div className="grid gap-1.5">
      <p className="text-micro text-ink-muted">Розмір рядків і кнопок</p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Розмір рядків і кнопок">
        {options.map(([v, l]) => (
          <button key={v} type="button" className="filter-chip" aria-pressed={density === v} onClick={() => setDensity(v)}>{l}</button>
        ))}
      </div>
    </div>
  );
}

export function Shell({ snap, current, counts, density, setDensity, collapsed, setCollapsed, hideNav, onKeys, onLogout, sending, draftCount, children }) {
  const [sheet, setSheet] = useState(null); // 'more' | 'profile'
  const me = snap.staff.find((s) => s.id === snap.meId);
  const allowed = (s) => canOpen(s, snap.role, me.canEditTexts);
  const moreActive = !MOBILE.some((s) => s.id === current);

  return (
    <div className="app-shell" data-collapsed={collapsed}>
      <nav className="sidebar" aria-label="Розділи">
        <div className="mb-2 flex items-center justify-between gap-2 px-1.5 pb-1">
          <img src={logo} alt="Bright Dentistry" className="nav-label h-7 w-auto" />
          <button type="button" className="btn-ghost btn-xs btn-square hidden xl:inline-flex" aria-label={collapsed ? 'Розгорнути меню' : 'Згорнути меню'} title={collapsed ? 'Розгорнути меню' : 'Згорнути меню'} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? <PanelLeftOpen size={18} aria-hidden="true" /> : <PanelLeftClose size={18} aria-hidden="true" />}
          </button>
        </div>
        {SECTIONS.map((s) => (
          <div key={s.id} className="contents">
            {s.group && <p className="nav-group nav-label">{s.group}</p>}
            <NavLink section={s} current={current} counts={counts} allowed={allowed(s)} />
          </div>
        ))}
        <div className="mt-auto border-t border-ink-line pt-2">
        <button type="button" className="flex w-full items-center gap-2 rounded-field px-1.5 py-1.5 text-left hover:bg-surface-hover" title={`${me.name}. Налаштування вигляду`} onClick={() => setSheet('profile')}>
          <Avatar name={me.name} />
          <span className="nav-label grid min-w-0">
            <b className="truncate text-small font-bold">{me.name}</b>
            <span className="text-micro text-ink-muted">{ROLE[snap.role]}</span>
          </span>
        </button>
        </div>
      </nav>

      <div className="flex min-h-0 min-w-0 flex-col">{children}</div>

      {!hideNav && (
        <nav className="bottom-nav" aria-label="Розділи">
          {MOBILE.map((s) => (
            <a key={s.id} href={`#/${s.id}`} aria-current={current === s.id ? 'page' : undefined}>
              <span className="relative">
                <s.icon size={22} aria-hidden="true" />
                {counts[s.id] > 0 && <span className="absolute -right-4 -top-2"><Counter value={counts[s.id]} label={counterLabel(s.id, counts[s.id])} /></span>}
              </span>
              {s.label}
            </a>
          ))}
          <button type="button" aria-haspopup="dialog" aria-current={moreActive ? 'page' : undefined} onClick={() => setSheet('more')}>
            <Menu size={22} aria-hidden="true" />Ще
          </button>
        </nav>
      )}

      {sheet && (
        <Modal title={sheet === 'more' ? 'Ще' : 'Профіль'} onClose={() => setSheet(null)}>
          <div className="flex items-center gap-2.5">
            <Avatar name={me.name} className="avatar-lg" />
            <p className="grid"><b className="text-row-strong">{me.name}</b><span className="text-small text-ink-muted">{ROLE[snap.role]}</span></p>
          </div>
          {sheet === 'more' && (
            <div className="grid gap-0.5">
              {SECTIONS.slice(4).map((s) => <NavLink key={s.id} section={s} current={current} counts={counts} allowed={allowed(s)} onNavigate={() => setSheet(null)} />)}
            </div>
          )}
          <Density density={density} setDensity={setDensity} />
          {onLogout && (
            <div className="grid justify-items-start gap-1.5 border-t border-ink-line pt-3">
              <button type="button" className="btn-danger btn-xs" disabled={sending} onClick={() => { setSheet(null); onLogout(); }}><LogOut size={18} aria-hidden="true" />Вийти</button>
              {sending && <p className="text-small text-ink-soft">Зачекайте кілька секунд: відповідь ще надсилається.</p>}
              {!sending && draftCount > 0 && <p className="text-small text-ink-soft">Незавершені відповіді ({draftCount}) буде видалено.</p>}
            </div>
          )}
          <div className="confirm-actions">
            <button type="button" className="btn-ghost btn-xs mr-auto max-md:hidden" onClick={() => { setSheet(null); onKeys(); }}><Keyboard size={18} aria-hidden="true" />Клавіші</button>
            <button type="button" className="btn-secondary btn-xs" onClick={() => setSheet(null)}>Закрити</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const minutes = (ts, now) => Math.max(1, Math.round((now - ts) / 60_000));

export function Topbar({ title, snap, now }) {
  const duty = snap.staff.find((s) => s.duty);
  const stale = snap.staleCards;
  const at = formatTime(snap.cardsUpdatedAt);
  return (
    <header className="topbar max-md:gap-x-3 max-md:gap-y-0">
      <h1 className="screen-title max-md:w-full">{title}</h1>
      {snap.cardsUpdatedAt && <span className={`freshness max-md:order-2 ${stale ? 'freshness-stale' : ''}`}>
        {stale ? <AlertTriangle size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" className="max-md:hidden" />}
        <span className="max-md:hidden">ClinicCards: оновлено о {at}{stale && `, ${minutes(snap.cardsUpdatedAt, now)} хв тому`}</span>
        <span className="md:hidden">ClinicCards {at}</span>
      </span>}
      {duty && (
        <>
          <span className="duty-chip max-md:hidden"><Avatar name={duty.name} className="!h-6 !w-6" />Черговий: {duty.name}</span>
          <span className="text-micro text-ink-muted md:hidden">Черговий: {shortName(duty.name)}</span>
        </>
      )}
    </header>
  );
}

export function StatusStrips({ snap, onRetry, onRefreshCards, refreshing }) {
  return (
    <>
      {!snap.online && (
        <div className="status-strip status-strip-error" role="alert">
          <WifiOff size={18} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 flex-1">Немає зв'язку з сервером. Нові повідомлення не надходять, відповіді не надсилаються.</span>
          <button type="button" className="btn-secondary btn-xs" onClick={onRetry}>Спробувати ще раз</button>
        </div>
      )}
      {snap.staleCards && (
        <div className="status-strip status-strip-attention" role="status">
          <AlertTriangle size={18} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 flex-1">Дані ClinicCards застаріли: оновлено о {formatTime(snap.cardsUpdatedAt)}. Візити можуть бути неточними.</span>
          <button type="button" className="btn-secondary btn-xs" disabled={refreshing} onClick={onRefreshCards}>{refreshing ? 'Оновлюємо…' : 'Оновити'}</button>
        </div>
      )}
      {snap.testMode && (
        <div className="status-strip status-strip-test" role="status">
          <FlaskConical size={18} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 flex-1">Тестовий режим: нагадування й анкети отримують лише тестувальники</span>
        </div>
      )}
    </>
  );
}
