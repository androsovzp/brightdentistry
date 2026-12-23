import { useCallback, useEffect, useMemo, useState } from 'react';
import { Entry, NoWay, Opening } from './auth/Gate.jsx';
import { Failed } from './components/Common.jsx';
import { Shell } from './components/Shell.jsx';
import { Icon, Out } from './components/ui.jsx';
import { Cab, useCab, useTimes } from './lib/cab.js';
import { HOURS, PHONE, tel } from './lib/clinic.js';
import { useAction, useLive, useNow, useRoute } from './lib/hooks.js';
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
  const [draft, setDraft] = useState({ text: '', files: [] }); // чернетка переживає перехід між екранами, але не закриття вкладки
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
  if (!cards.length) return <NoCard api={api} bot={bot} data={data} reload={reload} onLogout={onLogout} />;
  return (
    <Cab.Provider value={cab}>
      <Shell onLogout={onLogout}><Screen onLogout={onLogout} draft={draft} setDraft={setDraft} /></Shell>
    </Cab.Provider>
  );
}

const VIEWS = { home: 'home', visits: 'visits', book: 'visits', messages: 'messages', profile: 'profile' };

function Screen({ onLogout, draft, setDraft }) {
  const [first = 'home', id, action] = useRoute();
  return <Routes first={VIEWS[first] ? first : 'home'} id={id} action={action} onLogout={onLogout} draft={draft} setDraft={setDraft} />;
}

function Routes({ first, id, action, onLogout, draft, setDraft }) {
  const { api, data, card } = useCab();
  useEffect(() => { api.view(VIEWS[first]); }, [api, first]);
  if (first === 'messages') return <Messages draft={draft} setDraft={setDraft} />;
  if (first === 'profile') return <Profile onLogout={onLogout} />;
  if (card.closed) return <ClosedOnly />;
  if (first === 'book') return <Book />;
  if (first !== 'visits') return <Home />;
  if (!id || id === 'past') return <Visits tab={id} />;
  const visit = data.visits.find((v) => v.id === decodeURIComponent(id));
  if (!visit) return <Gone />;
  return action === 'move' ? <Move key={visit.id} visit={visit} /> : <VisitPage visit={visit} />;
}

function NoCard({ api, bot, data, reload, onLogout }) {
  const [needPhone, setNeedPhone] = useState(!data.phoneKnown);
  const link = useAction(async () => {
    try { await api.link(); } catch (e) {
      if (e.code !== 'phone') throw e;
      setNeedPhone(true);
    }
    await reload(); // картка могла знайтися одразу
  });
  const out = <button type="button" className="btn-text" onClick={onLogout}>Вийти</button>;
  if (data.linkPending) {
    return (
      <Entry icon="check" title="Запит передано" text={`Відповімо в робочий час: ${HOURS}. Повідомлення прийде в Telegram.`}>
        <div className="grid w-full gap-2"><a className="btn-secondary" href={tel(PHONE)}><Icon name="phone" />Подзвонити</a>{out}</div>
      </Entry>
    );
  }
  return (
    <Entry icon="user" title="Ми ще не знаємо, яка картка ваша" text={needPhone ? 'Поділіться номером телефону в боті, і ми знайдемо вашу картку.' : 'Надішліть запит, і Відділ турботи Bright знайде вашу картку.'}>
      <div className="grid w-full gap-2">
        {needPhone && bot
          ? <Out className="btn-primary" href={`${bot}?start=connect`}><Icon name="send" />Поділитися номером</Out>
          : <button type="button" className="btn-primary" aria-disabled={link.busy || undefined} onClick={link.run}>{link.busy ? 'Надсилаємо' : 'Надіслати запит'}</button>}
        {link.error && <p className="field-error justify-center" role="alert">Не вдалося надіслати. Спробуйте ще раз.</p>}
        {out}
      </div>
      <NoWay />
    </Entry>
  );
}
