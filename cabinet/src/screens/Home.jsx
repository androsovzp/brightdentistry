import { Contact, Empty, Fresh, Stale } from '../components/Common.jsx';
import { Icon, Note } from '../components/ui.jsx';
import { VisitCard, VisitRow } from '../components/Visit.jsx';
import { useCab } from '../lib/cab.js';
import { greeting, visitOf, visitsOf } from '../lib/names.js';
import { dayMonth, dayTitle, moment, sameDay, time } from '../lib/time.js';
import { isQuiet, nearest } from '../lib/visits.js';

function todoItems({ data, card, now }) {
  const items = [];
  if (data.unread > 0) items.push({ key: 'msg', icon: 'message-circle', href: '#/messages', title: data.unread > 1 ? `Нові відповіді: ${data.unread}` : 'Нова відповідь', note: `Відділ турботи Bright, ${moment(data.replyAt, now)}` });
  // Візит іншої картки, який чекає підтвердження: щоб не шукати його, перемикаючи картки
  data.visits.filter((v) => v.canConfirm && v.card !== card.id).forEach((v) => {
    const owner = data.cards.find((c) => c.id === v.card);
    items.push({ key: v.id, icon: 'calendar-check', href: `#/visits/${encodeURIComponent(v.id)}`, title: owner.child ? `${visitOf(owner.first)} можна підтвердити` : 'Ваш візит можна підтвердити', note: `${dayTitle(v.start)}, ${time(v.start)}` });
  });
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
            : <Empty title="Майбутніх візитів немає" action={<a className="btn-primary" href="#/book">Записатися</a>}>Залиште запит, і ми підберемо час.</Empty>}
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

// Дитині виповнилося 18: доступ опікуна закрито, інших відкритих карток немає
export function ClosedOnly() {
  const { data } = useCab();
  return (
    <main className="cab-main">
      <h1 className="cab-title">Добрий день</h1>
      {data.cards.map((c) => <AdultNote key={c.id} card={c} />)}
      <Contact />
    </main>
  );
}
export const AdultNote = ({ card }) => (
  <Note icon="info" title={`${card.name}: уже 18 років`} action={<a className="btn-secondary btn-sm" href="#/messages"><Icon name="message-circle" />Написати</a>}>
    Тепер цю картку бачить лише її власник. Якщо доступ потрібен і вам, зверніться разом у клініку.
  </Note>
);
