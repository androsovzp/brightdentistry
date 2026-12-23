import { useCallback, useEffect, useMemo, useState } from 'react';
import { Entry, NoWay, Opening } from './auth/Gate.jsx';
import { Failed } from './components/Common.jsx';
import { Shell } from './components/Shell.jsx';
import { Icon, Out } from './components/ui.jsx';
import { Cab, useCab, useTimes } from './lib/cab.js';
import { HOURS, PHONE, tel } from './lib/clinic.js';
import { useLive, useNow, useRoute } from './lib/hooks.js';
import { Book } from './screens/Book.jsx';
import { ClosedOnly, Home } from './screens/Home.jsx';
import { Messages } from './screens/Messages.jsx';
import { Move } from './screens/Move.jsx';
import { Profile } from './screens/Profile.jsx';
import { Gone, VisitPage } from './screens/VisitPage.jsx';
import { Visits } from './screens/Visits.jsx';

const POLL_MS = 30_000;
const CARD = 'cab.card';
const stored = () => { try { return sessionStorage.getItem(CARD); } catch { return null; } };

export default function App({ api, bot, onLogout }) {
  const live = useLive(api.overview, POLL_MS);
  const now = useNow();
  const times = useTimes();
  const [chosen, setChosen] = useState(stored);
  const { data, reload, offline } = live;
  const setCard = useCallback((id) => {
    setChosen(id);
    try { sessionStorage.setItem(CARD, id); } catch { /* приватний режим */ }
  }, []);

  // Запам'ятовуємо час, з яким візит з'явився на екрані вперше
  const { seen, accept } = times;
  useEffect(() => {
    const fresh = data?.visits.filter((v) => !seen[v.id]);
    if (fresh?.length) accept(fresh);
  }, [data, seen, accept]);

  const cards = data?.cards || [];
  const open = cards.filter((c) => !c.closed);
  const card = open.find((c) => c.id === chosen) || open[0] || cards[0];
  const cab = useMemo(() => ({ api, bot, data, now, card, setCard, reload, offline, times }), [api, bot, data, now, card, setCard, reload, offline, times]);

  if (live.error) return <div className="cab"><main className="cab-entry"><Failed title="Не вдалося відкрити кабінет" onRetry={reload}>{live.error.status === 0 && 'Перевірте інтернет.'}</Failed></main></div>;
  if (!data) return <Opening />;
  if (!cards.length) return <NoCard bot={bot} data={data} onLogout={onLogout} />;
  return (
    <Cab.Provider value={cab}>
      <Shell onLogout={onLogout}><Screen onLogout={onLogout} /></Shell>
    </Cab.Provider>
  );
}

const VIEWS = { home: 'home', visits: 'visits', book: 'visits', messages: 'messages', profile: 'profile' };

function Screen({ onLogout }) {
  const [first = 'home', id, action] = useRoute();
  return <Routes first={VIEWS[first] ? first : 'home'} id={id} action={action} onLogout={onLogout} />;
}

function Routes({ first, id, action, onLogout }) {
  const { api, data, card } = useCab();
  useEffect(() => { api.view(VIEWS[first]); }, [api, first]);
  if (first === 'messages') return <Messages />;
  if (first === 'profile') return <Profile onLogout={onLogout} />;
  if (card.closed) return <ClosedOnly />;
  if (first === 'book') return <Book />;
  if (first !== 'visits') return <Home />;
  if (!id || id === 'past') return <Visits tab={id} />;
  const visit = data.visits.find((v) => v.id === decodeURIComponent(id));
  if (!visit) return <Gone />;
  return action === 'move' ? <Move key={visit.id} visit={visit} /> : <VisitPage visit={visit} />;
}

function NoCard({ bot, data, onLogout }) {
  const out = <button type="button" className="btn-text" onClick={onLogout}>Вийти</button>;
  if (data.linkPending) {
    return (
      <Entry icon="check" title="Запит передано" text={`Відповімо в робочий час: ${HOURS}. Повідомлення прийде в Telegram.`}>
        <div className="grid w-full gap-2"><a className="btn-secondary" href={tel(PHONE)}><Icon name="phone" />Подзвонити</a>{out}</div>
      </Entry>
    );
  }
  return (
    <Entry icon="user" title="Ми ще не знаємо, яка картка ваша" text="Поділіться номером телефону в боті, і ми знайдемо вашу картку.">
      <div className="grid w-full gap-2">
        {bot && <Out className="btn-primary" href={`${bot}?start=connect`}><Icon name="send" />Поділитися номером</Out>}
        {out}
      </div>
      <NoWay />
    </Entry>
  );
}
