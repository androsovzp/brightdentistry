import { useState } from 'react';
import { useCab } from '../lib/cab.js';
import { tel } from '../lib/clinic.js';
import { dayMonth, dayTitle, range, time } from '../lib/time.js';
import { askedText, googleUrl, isQuiet } from '../lib/visits.js';
import { inTelegram } from '../auth/telegram.js';
import { PersonTag } from './People.jsx';
import { Icon, Leaf, Note, Out, Sheet, Status } from './ui.jsx';

export function VisitInfo({ visit: v, tag }) {
  const { data } = useCab();
  return (
    <div className="visit-info">
      {tag && <PersonTag cards={data.cards} id={v.card} />}
      <p className="visit-time"><span className="sr-only">{dayTitle(v.start)}, </span>{range(v.start, v.end)}</p>
      {v.doctor && <p className="visit-doctor">{v.doctor}</p>}
      <p className="visit-meta">Прийом{v.specialty && ` · ${v.specialty}`}</p>
      <div className="mt-1"><Status value={v.status} /></div>
    </div>
  );
}

// Рядок списку. Минулі візити не відкриваються: у першій версії про них більше нічого показати.
export function VisitRow({ visit: v, tag, open = true }) {
  const Row = open ? 'a' : 'div';
  return (
    <Row className={`visit-row ${open ? '' : 'hover:!bg-paper'}`} data-quiet={isQuiet(v)} href={open ? `#/visits/${encodeURIComponent(v.id)}` : undefined}>
      <Leaf at={v.start} small quiet={isQuiet(v)} />
      <VisitInfo visit={v} tag={tag} />
      {open && <Icon name="chevron-right" className="h-5 w-5 self-center text-ink-muted" />}
    </Row>
  );
}

function moved(visits, seen) {
  const v = visits.find((x) => seen[x.id] && (seen[x.id].start !== x.start || seen[x.id].doctor !== x.doctor));
  if (!v) return null;
  const old = seen[v.id];
  if (old.start === v.start) return ['Змінився лікар', `Тепер вас прийме ${v.doctor || 'інший лікар'}.`];
  const sameDate = dayMonth(old.start) === dayMonth(v.start);
  const say = (ts) => (sameDate ? time(ts) : `${dayMonth(ts)} о ${time(ts)}`);
  return ['Час візиту змінився', `Було ${say(old.start)}, тепер ${say(v.start)}.`];
}

// Картка візиту: лише показує. visits — один візит або всі візити одного дня
export function VisitCard({ visits, title, level = 2, tag, today, details }) {
  const { data, times } = useCab();
  const changed = moved(visits, times.seen);
  const [v] = visits;
  const one = visits.length === 1;
  const H = `h${level}`;
  const done = visits.every((x) => x.status === 'confirmed' && !x.asked);

  return (
    <>
      {changed && <Note tone="attention" icon="refresh-cw" title={changed[0]} action={<button type="button" className="btn-secondary btn-sm" onClick={() => times.accept(visits)}>Зрозуміло</button>}>{changed[1]}</Note>}
      <section className="visit-hero">
        <H className={level === 1 ? 'cab-title' : 'text-h3'}>{title}</H>
        <div className="visit-top"><Leaf at={v.start} /><VisitInfo visit={v} tag={tag} /></div>
        {visits.slice(1).map((x) => <div key={x.id} className="visit-day"><VisitInfo visit={x} tag={tag} /></div>)}
        {visits.filter((x) => x.asked).map((x) => (
          <Note key={x.id} tone="info" icon="send" title="Запит передано">{one ? askedText(x) : `${time(x.start)}. ${askedText(x)}`}</Note>
        ))}
        {done && <p className="visit-done"><Icon name="calendar-check" />{one ? 'Візит підтверджено' : 'Візити підтверджено'}</p>}
        {(today || details) && (
          <div className="visit-actions">
            {today && <Out className="btn-primary" href={data.clinic.route}><Icon name="map-pin" />Прокласти маршрут</Out>}
            {today && <a className="btn-secondary" href={tel(data.clinic.phone)}><Icon name="phone" />Подзвонити</a>}
            {details && visits.map((x) => (
              <a key={x.id} className="btn-secondary" href={`#/visits/${encodeURIComponent(x.id)}`}>{one ? 'Деталі' : `Візит о ${time(x.start)}`}</a>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

export function CalendarSheet({ visit, onClose }) {
  const { api, data } = useCab();
  const file = api.calendarUrl(visit);
  return (
    <Sheet title="Додати в календар" onClose={onClose}>
      <div className="grid gap-2">
        <Out className="btn-secondary" href={googleUrl(visit, data.clinic.address)}>Google Календар</Out>
        {!inTelegram() && <a className="btn-secondary" href={file} download="bright.ics"><Icon name="download" />Файл для Apple й інших</a>}
      </div>
      <p className="text-sm text-ink-soft">
        У календарі буде написано «Візит у Bright», час і адреса. Імені лікаря там немає.
        {inTelegram() && ' Щоб завантажити файл для календаря Apple, відкрийте кабінет у браузері.'}
      </p>
    </Sheet>
  );
}

export function Directions({ visit }) {
  const { data } = useCab();
  const [adding, setAdding] = useState(false);
  return (
    <section className="cab-card">
      <h2 className="text-h3">Як дістатися</h2>
      <p>{data.clinic.address}</p>
      <Out className="btn-secondary" href={data.clinic.route}><Icon name="map-pin" />Прокласти маршрут</Out>
      <button type="button" className="btn-secondary" onClick={() => setAdding(true)}><Icon name="calendar-plus" />Додати в календар</button>
      {adding && <CalendarSheet visit={visit} onClose={() => setAdding(false)} />}
    </section>
  );
}
