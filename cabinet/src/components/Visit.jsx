import { useState } from 'react';
import { useCab } from '../lib/cab.js';
import { tel } from '../lib/clinic.js';
import { useAction } from '../lib/hooks.js';
import { dayMonth, dayTitle, range, time } from '../lib/time.js';
import { askedText, googleUrl, isQuiet } from '../lib/visits.js';
import { inTelegram } from '../auth/telegram.js';
import { PersonTag } from './People.jsx';
import { Busy, Icon, Leaf, Note, Out, Sheet, Status } from './ui.jsx';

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

// Підтвердження одного чи кількох візитів того самого дня
function useConfirm(visits) {
  const { api, reload, times } = useCab();
  const action = useAction(async () => {
    try {
      for (const v of visits) await api.confirm(v); // по черзі: якщо другий не вдасться, перший уже підтверджено
      times.accept(visits);
    } finally {
      await reload();
    }
  });
  return action;
}

const PROBLEM = {
  offline: ['attention', 'wifi-off', 'Зараз не можемо підтвердити візит', "Немає зв'язку з розкладом клініки. Візит у силі. Спробуйте за кілька хвилин або зателефонуйте нам."],
  changed: ['attention', 'refresh-cw', 'Запис щойно змінився', 'Перевірте його й підтвердьте ще раз.'],
  asked: ['info', 'send', 'Запит щодо цього візиту вже передано', "Ми зв'яжемося з вами. Візит поки в силі."],
  early: ['', 'clock', 'Підтверджувати ще рано', 'Кнопка з\'явиться ближче до візиту.'],
  net: ['error', 'x-circle', 'Не вдалося підтвердити', "Перевірте інтернет і спробуйте ще раз або зателефонуйте нам."],
};

function moved(visits, seen) {
  const v = visits.find((x) => seen[x.id] && (seen[x.id].start !== x.start || seen[x.id].doctor !== x.doctor));
  if (!v) return null;
  const old = seen[v.id];
  if (old.start === v.start) return ['Змінився лікар', `Тепер вас прийме ${v.doctor || 'інший лікар'}.`];
  const sameDate = dayMonth(old.start) === dayMonth(v.start);
  const say = (ts) => (sameDate ? time(ts) : `${dayMonth(ts)} о ${time(ts)}`);
  return ['Час візиту змінився', `Було ${say(old.start)}, тепер ${say(v.start)}.`];
}

// Картка з візитом і діями. visits — один візит або всі візити одного дня
export function VisitCard({ visits, title, level = 2, tag, today, details }) {
  const { data, now, times } = useCab();
  const open = visits.filter((v) => v.canConfirm);
  const confirm = useConfirm(open);
  const changed = moved(visits, times.seen);
  const [v] = visits;
  const one = visits.length === 1;
  const H = `h${level}`;
  const problem = confirm.error && !(confirm.error.code === 'changed' && changed) && (PROBLEM[confirm.error.code] || PROBLEM.net);
  const done = visits.every((x) => x.status === 'confirmed' && !x.asked);
  const opensAt = one && !v.canConfirm && !v.asked && ['planned', 'waiting', 'pre'].includes(v.status) && v.confirmFrom > now ? v.confirmFrom : null;
  const move = (x) => `#/visits/${encodeURIComponent(x.id)}/move`;

  return (
    <>
      {changed && (
        <Note tone="attention" icon="refresh-cw" title={changed[0]} action={!open.length && <button type="button" className="btn-secondary btn-sm" onClick={() => times.accept(visits)}>Зрозуміло</button>}>
          {changed[1]}{open.length > 0 && ' Перевірте й підтвердьте ще раз.'}
        </Note>
      )}
      <section className="visit-hero">
        <H className={level === 1 ? 'cab-title' : 'text-h3'}>{title}</H>
        <div className="visit-top"><Leaf at={v.start} /><VisitInfo visit={v} tag={tag} /></div>
        {visits.slice(1).map((x) => <div key={x.id} className="visit-day"><VisitInfo visit={x} tag={tag} /></div>)}
        {visits.filter((x) => x.asked).map((x) => (
          <Note key={x.id} tone="info" icon="send" title="Запит передано">{one ? askedText(x) : `${time(x.start)}. ${askedText(x)}`}</Note>
        ))}
        {opensAt && !details && <p className="text-sm">Підтвердити візит можна буде з {dayMonth(opensAt)}, {time(opensAt)}.</p>}
        {done && <p className="visit-done"><Icon name="calendar-check" />{one ? 'Візит підтверджено' : 'Візити підтверджено'}</p>}
        {problem && <Note tone={problem[0]} icon={problem[1]} title={problem[2]}>{problem[3]}</Note>}
        <div className="visit-actions">
          {open.length > 0 && (
            <Busy busy={confirm.busy} busyText="Підтверджуємо" icon="check" onClick={confirm.run}>
              {open.length > 1 ? 'Підтвердити обидва' : changed ? 'Підтвердити новий час' : one ? 'Підтвердити' : `Підтвердити візит о ${time(open[0].start)}`}
            </Busy>
          )}
          {today && <Out className={open.length ? 'btn-secondary' : 'btn-primary'} href={data.clinic.route}><Icon name="map-pin" />Прокласти маршрут</Out>}
          {today && <a className="btn-secondary" href={tel(data.clinic.phone)}><Icon name="phone" />Подзвонити</a>}
          {one && !today && v.canAsk && !(details && opensAt) && <a className="btn-secondary" href={move(v)}>{v.asked ? 'Змінити запит' : 'Перенести або скасувати'}</a>}
          {details && (!one || opensAt || today || !v.canAsk) && visits.map((x) => (
            <a key={x.id} className="btn-secondary" href={`#/visits/${encodeURIComponent(x.id)}`}>{one ? 'Деталі' : `Візит о ${time(x.start)}`}</a>
          ))}
        </div>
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
