import { useState } from 'react';
import { FlaskConical, X } from 'lucide-react';
import { Modal } from './ui.jsx';

// Смужка лише для демо: показує стани, які в житті трапляються самі. Зі справжнім сервером її не буде.
export function DemoBar({ api, snap, dialogId, onHide }) {
  const [open, setOpen] = useState(false);
  const { demo } = api;
  const act = (fn) => () => { setOpen(false); fn(); };
  const toggles = [
    ["Немає зв'язку", !snap.online, () => demo.toggle('online')],
    ['Дані ClinicCards застаріли', snap.staleCards, () => demo.setStale(!snap.staleCards)],
    ['Тестовий режим бота', snap.testMode, () => demo.toggle('testMode')],
    ['Завантаження', snap.loading, () => demo.toggle('loading')],
    ['Порожні черги', snap.dialogs.length === 0, () => demo.setEmpty(snap.dialogs.length > 0)],
    ['Я — головний адміністратор', snap.role === 'head', () => demo.setRole(snap.role === 'head' ? 'admin' : 'head')],
  ];
  return (
    <div className="flex items-center gap-2 bg-ink px-3 text-micro text-white">
      <FlaskConical size={14} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">Демо: усі люди й розмови вигадані</span>
      <button type="button" className="min-h-control rounded-full px-2.5 font-extrabold underline underline-offset-4" onClick={() => setOpen(true)}>Показати стани</button>
      <button type="button" className="grid h-control w-control place-items-center rounded-full" aria-label="Сховати смужку демо" onClick={onHide}><X size={16} aria-hidden="true" /></button>
      {open && (
        <Modal title="Стани для перегляду" onClose={() => setOpen(false)}>
          <p className="text-small text-ink-soft">Події</p>
          <div className="grid gap-1.5">
            <button type="button" className="btn-secondary btn-xs" disabled={!dialogId} onClick={act(() => demo.patientWrites(dialogId))}>Пацієнт пише у відкриту розмову</button>
            <button type="button" className="btn-secondary btn-xs" disabled={!dialogId} onClick={act(() => demo.colleagueTakes(dialogId))}>Колега бере відкриту розмову</button>
            <button type="button" className="btn-secondary btn-xs" onClick={act(demo.newDialogs)}>З&apos;являються 3 нові розмови</button>
          </div>
          <p className="text-small text-ink-soft">Режими</p>
          <div className="grid">
            {toggles.map(([label, on, fn]) => (
              <button key={label} type="button" role="switch" aria-checked={on} className="switch text-left" onClick={fn}><i />{label}</button>
            ))}
          </div>
          <div className="confirm-actions">
            <button type="button" className="btn-ghost btn-xs" onClick={act(demo.reset)}>Почати спочатку</button>
            <button type="button" className="btn-primary btn-xs" onClick={() => setOpen(false)}>Готово</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
