import { useCab } from '../lib/cab.js';
import { PHONE, tel } from '../lib/clinic.js';
import { moment } from '../lib/time.js';
import { Icon, Note, Out } from './ui.jsx';

// Пише пацієнт лише в Telegram: кабінет тільки показує розмову. Немає адреси бота — немає й кнопки
export function Write({ className = 'btn-secondary btn-sm', children = 'Написати в Telegram' }) {
  const { bot } = useCab();
  return bot ? <Out className={className} href={bot}><Icon name="send" />{children}</Out> : null;
}

export function Fresh() {
  const { data, now, offline } = useCab();
  if (!data.updatedAt || data.stale || offline) return null;
  return <p className="fresh"><Icon name="refresh-cw" className="" />Оновлено о {moment(data.updatedAt, now)}</p>;
}

export function Stale() {
  const { data, now, offline } = useCab();
  if (!data.stale && !offline) return null;
  return (
    <Note tone="attention" icon="clock" title={data.updatedAt ? `Показуємо дані станом на ${moment(data.updatedAt, now)}` : 'Розклад ще не завантажився'}>
      {offline ? "Немає зв'язку з кабінетом. Перевірте інтернет." : "Зараз немає зв'язку з розкладом клініки."} Нові зміни з'являться згодом.
    </Note>
  );
}

export function Failed({ title, onRetry, children }) {
  return (
    <Note
      tone="error" icon="x-circle" title={title}
      action={<><button type="button" className="btn-secondary btn-sm" onClick={onRetry}>Спробувати ще раз</button><a className="btn-secondary btn-sm" href={tel(PHONE)}><Icon name="phone" />Подзвонити</a></>}
    >
      {children} Спробуйте ще раз або зателефонуйте нам.
    </Note>
  );
}

export function Contact() {
  const { data: { clinic } } = useCab();
  return (
    <section className="contact">
      <h2 className="text-h3">Клініка</h2>
      <div className="grid gap-1"><a className="contact-phone" href={tel(clinic.phone)}>{clinic.phone}</a><p className="visit-meta">{clinic.address}</p></div>
      <p className={`contact-hours ${clinic.open ? 'text-success' : 'text-ink-soft'}`}><Icon name="clock" />{clinic.today}</p>
      <div className="contact-actions">
        <a className="btn-secondary btn-sm" href={tel(clinic.phone)}><Icon name="phone" />Подзвонити</a>
        <Out className="btn-secondary btn-sm" href={clinic.route}><Icon name="map-pin" />Маршрут</Out>
        <Write>Написати</Write>
      </div>
    </section>
  );
}

export function Questions({ title = 'Є запитання?', children = 'Напишіть Відділу турботи Bright у Telegram або зателефонуйте.' }) {
  const { data } = useCab();
  return (
    <section className="cab-card">
      <h2 className="text-h3">{title}</h2>
      <p>{children}</p>
      <div className="flex flex-wrap gap-2 [&>*]:flex-auto">
        <Write />
        <a className="btn-secondary btn-sm" href={tel(data.clinic.phone)}><Icon name="phone" />Подзвонити</a>
      </div>
    </section>
  );
}

export function Empty({ mascot = 'mascot-brushes', title, children, action }) {
  return (
    <div className="cab-card justify-items-center py-8 text-center">
      <span className={`mascot ${mascot}`} />
      <h2 className="text-h3">{title}</h2>
      <p className="max-w-read">{children}</p>
      {action}
    </div>
  );
}

// Записує лише клініка, тому тут тільки контакти
export function NoVisits() {
  const { data } = useCab();
  return (
    <Empty
      title="Майбутніх візитів немає"
      action={<div className="flex flex-wrap justify-center gap-2"><a className="btn-primary" href={tel(data.clinic.phone)}><Icon name="phone" />Подзвонити</a><Write className="btn-secondary" /></div>}
    >
      Щоб записатися, зателефонуйте або напишіть нам. Коли адміністратор запише вас, візит з'явиться тут.
    </Empty>
  );
}
