import { useEffect } from 'react';
import { Contact, Questions, Stale } from '../components/Common.jsx';
import { Icon, Note } from '../components/ui.jsx';
import { Directions, VisitCard } from '../components/Visit.jsx';
import { useCab } from '../lib/cab.js';
import { dayTitle } from '../lib/time.js';
import { isOff, isQuiet } from '../lib/visits.js';

export const Back = ({ href, children }) => <a className="cab-back" href={href}><Icon name="chevron-left" />{children}</a>;

export function Gone() {
  return (
    <main className="cab-main">
      <Back href="#/visits">Усі візити</Back>
      <h1 className="cab-title">Візит</h1>
      <Note icon="calendar-off" title="Цього візиту вже немає серед майбутніх">Він міг відбутися або змінитися. Перевірте список візитів чи зателефонуйте нам.</Note>
      <Contact />
    </main>
  );
}

export function VisitPage({ visit: v }) {
  const { data, card, setCard } = useCab();
  // Відкрили візит дитини з «Візити родини»: у шапці має бути її картка
  useEffect(() => { if (v.card !== card.id) setCard(v.card); }, [v.card, card.id, setCard]);
  const owner = data.cards.find((c) => c.id === v.card);
  return (
    <main className="cab-main">
      <Back href="#/visits">Усі візити</Back>
      <Stale />
      <div className="cab-cols">
        <div className="cab-stack">
          <VisitCard key={v.id} visits={[v]} level={1} title={dayTitle(v.start)} tag={owner?.child} />
        </div>
        <div className="cab-stack">
          {!isOff(v) && <Directions visit={v} />}
          {isQuiet(v) ? <Questions /> : <Questions title="Плани змінилися?">Щоб підтвердити, перенести чи скасувати візит, напишіть нам у Telegram або зателефонуйте.</Questions>}
        </div>
      </div>
    </main>
  );
}
