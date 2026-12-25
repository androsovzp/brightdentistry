import { useCallback } from 'react';
import { Failed, Write } from '../components/Common.jsx';
import { PersonList } from '../components/People.jsx';
import { Icon, Skeleton } from '../components/ui.jsx';
import { useCab } from '../lib/cab.js';
import { tel } from '../lib/clinic.js';
import { go, useAction, useLive } from '../lib/hooks.js';
import { genitive } from '../lib/names.js';
import { date } from '../lib/time.js';
import { ClosedNote } from './Home.jsx';

const CONSENTS = [
  ['service', 'Сервісні повідомлення', 'Нагадування про візити й відповіді Відділу турботи в Telegram.'],
  ['marketing', 'Новини та акції', 'Рідкісні повідомлення про новини клініки.'],
];

function Consent({ title, text, value }) {
  return (
    <div className="consent">
      <div className="flex min-h-tap flex-wrap items-center justify-between gap-2"><b>{title}</b><span className={`status ${value.on ? 'status-success' : 'status-done'}`}><Icon name={value.on ? 'check' : 'x'} className="" />{value.on ? 'Увімкнено' : 'Вимкнено'}</span></div>
      <p className="text-sm text-ink-soft">{text}</p>
      {value.at && <p className="fresh">{value.on ? 'Надано' : 'Відкликано'} {date(value.at)}</p>}
    </div>
  );
}

function CardData({ card }) {
  const rows = [["Ім'я", card.name], ['Дата народження', card.birthday], ['Телефон', card.phone], ['Номер картки', card.code]].filter((r) => r[1]);
  const whose = genitive(card.first);
  return (
    <section className="cab-block">
      <h2 className="cab-h2">{card.child && whose ? `Дані картки ${whose}` : 'Дані картки'}</h2>
      <div className="cab-card">
        <dl className="cab-kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </div>
    </section>
  );
}

function Sessions({ list, onEnded, onLogout }) {
  const { api } = useCab();
  const end = useAction(async (id) => { await api.endSession(id); await onEnded(); });
  const out = useAction(onLogout);
  return (
    <section className="cab-block">
      <h2 className="cab-h2">Де виконано вхід</h2>
      <div className="cab-card">
        {list.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-3">
            <Icon name={/Android|iOS|iPhone|iPad|Telegram/.test(s.device) ? 'smartphone' : 'monitor'} className="h-6 w-6 text-ink-soft" />
            <span className="min-w-[9rem] flex-1"><b className="block">{s.device}</b><small className="text-small text-ink-soft">{s.current ? 'Цей пристрій' : `Востаннє ${date(s.seenAt)}`}</small></span>
            {s.current
              ? <button type="button" className="btn-secondary btn-sm" onClick={out.run}>Вийти</button>
              : <button type="button" className="btn-secondary btn-sm" aria-label={`Завершити вхід: ${s.device}`} onClick={() => end.run(s.id)}>Завершити</button>}
          </div>
        ))}
        {(end.error || out.error) && <p className="field-error" role="alert">Не вийшло. Спробуйте ще раз.</p>}
      </div>
    </section>
  );
}

export function Profile({ onLogout }) {
  const { api, data, card, setCard } = useCab();
  const profile = useLive(useCallback(() => api.profile(), [api]));
  const closed = data.cards.filter((c) => c.closed);
  return (
    <main className="cab-main">
      <h1 className="cab-title">Профіль і родина</h1>
      <div className="cab-cols">
        <div className="cab-stack">
          <section className="cab-block">
            <h2 className="cab-h2">Картки родини</h2>
            <PersonList cards={data.cards} current={card.id} onPick={(id) => { setCard(id); go('home'); }} />
            {closed.map((c) => <ClosedNote key={c.id} card={c} />)}
          </section>
          {!card.closed && <CardData card={card} />}
        </div>
        <div className="cab-stack">
          {profile.error && <Failed title="Не вдалося показати згоди та входи" onRetry={profile.reload} />}
          {!profile.data && !profile.error && <Skeleton />}
          {profile.data && (
            <>
              <section className="cab-block">
                <h2 className="cab-h2">Згоди</h2>
                {CONSENTS.map(([kind, title, text]) => <Consent key={kind} title={title} text={text} value={profile.data.consents[kind]} />)}
              </section>
              <Sessions list={profile.data.sessions} onEnded={profile.reload} onLogout={onLogout} />
            </>
          )}
          <section className="cab-card">
            <h2 className="text-h3">Потрібно щось змінити?</h2>
            <p>Кабінет лише показує ваші дані. Щоб виправити їх, додати чи прибрати картку, змінити згоди, отримати копію або видалити дані, напишіть нам.</p>
            <div className="flex flex-wrap gap-2 [&>*]:flex-auto"><Write /><a className="btn-secondary btn-sm" href={tel(data.clinic.phone)}><Icon name="phone" />Подзвонити</a></div>
          </section>
        </div>
      </div>
    </main>
  );
}
