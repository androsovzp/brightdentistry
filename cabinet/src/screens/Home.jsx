import { Contact, Fresh, NoVisits, Stale, Write } from '../components/Common.jsx';
import { Icon, Note } from '../components/ui.jsx';
import { VisitCard, VisitRow } from '../components/Visit.jsx';
import { useCab } from '../lib/cab.js';
import { greeting, visitsOf } from '../lib/names.js';
import { dayMonth, moment, sameDay } from '../lib/time.js';
import { isQuiet, nearest } from '../lib/visits.js';

function todoItems({ data, now }) {
  const items = [];
  if (data.unread > 0) items.push({ key: 'msg', icon: 'message-circle', href: '#/messages', title: data.unread > 1 ? `Нові відповіді: ${data.unread}` : 'Нова відповідь', note: `Відділ турботи Bright, ${moment(data.replyAt, now)}` });
  return items;
}

function Todo({ items, className }) {
  if (!items.length) return null;
  return (
    <div className={className}>
      <section className="cab-block">
        <h2 className="cab-h2">Потребує уваги</h2>
        <div className="todo">
          {items.map((i) => (
            <a key={i.key} href={i.href}><span className="todo-icon"><Icon name={i.icon} /></span><span className="min-w-0"><b>{i.title}</b><small>{i.note}</small></span><Icon name="chevron-right" /></a>
          ))}
        </div>
      </section>
    </div>
  );
}

export function Home() {
  const cab = useCab();
  const { data, card, now } = cab;
  const day = nearest(data.visits, card.id);
  const family = data.visits.filter((v) => v.card !== card.id && !isQuiet(v)).slice(0, 5);
  const todo = todoItems(cab);
  const today = day.length > 0 && sameDay(day[0].start, now);
  const title = today ? 'Сьогодні' : day.length > 1 ? `${day.length === 2 ? 'Два візити' : 'Візити'} ${dayMonth(day[0].start)}` : 'Найближчий візит';
  return (
    <main className="cab-main">
      <div className="grid gap-1"><h1 className="cab-title">{card.child ? visitsOf(card.first) : greeting(card.first)}</h1><Fresh /></div>
      <Stale />
      <div className="cab-cols">
        <div className="cab-stack">
          {day.length
            ? <VisitCard key={day[0].id} visits={day} title={title} tag={card.child} today={today} details />
            : <NoVisits />}
          <Todo items={todo} className="cab-only-m" />
        </div>
        <div className="cab-stack">
          <Todo items={todo} className="cab-only-w" />
          {family.length > 0 && (
            <section className="cab-block"><h2 className="cab-h2">Візити родини</h2><div className="visit-list">{family.map((v) => <VisitRow key={v.id} visit={v} tag />)}</div></section>
          )}
          <Contact />
        </div>
      </div>
    </main>
  );
}

// Відкритих карток немає: дитині виповнилося 18 або доступ закрила команда
export function ClosedOnly() {
  const { data } = useCab();
  return (
    <main className="cab-main">
      <h1 className="cab-title">Добрий день</h1>
      {data.cards.map((c) => <ClosedNote key={c.id} card={c} />)}
      <Contact />
    </main>
  );
}
export const ClosedNote = ({ card }) => (card.reason === 'clinic' ? (
  <Note icon="lock" title={`${card.name}: доступ закрито`} action={<Write />}>
    Клініка закрила цю картку в кабінеті. Якщо це помилка, напишіть нам.
  </Note>
) : (
  <Note icon="info" title={`${card.name}: уже 18 років`} action={<Write />}>
    Тепер цю картку бачить лише її власник. Якщо доступ потрібен і вам, зверніться разом у клініку.
  </Note>
));
