import { useCallback, useState } from 'react';
import { Failed } from '../components/Common.jsx';
import { PersonList } from '../components/People.jsx';
import { Busy, Icon, Note, Radios, Sheet, Skeleton } from '../components/ui.jsx';
import { useCab, useRequestKey } from '../lib/cab.js';
import { go, useAction, useLive } from '../lib/hooks.js';
import { genitive } from '../lib/names.js';
import { date } from '../lib/time.js';
import { AdultNote } from './Home.jsx';

const CONSENTS = [
  ['service', 'Сервісні повідомлення', 'Нагадування про візити й відповіді Відділу турботи в Telegram.'],
  ['marketing', 'Новини та акції', 'Рідкісні повідомлення про новини клініки.'],
];

function Consent({ kind, title, text, value, onSaved }) {
  const { api } = useCab();
  const [next, setNext] = useState(null); // показуємо вибір одразу, а якщо не збережеться — повертаємо
  const save = useAction(async (on) => {
    setNext(on);
    try { await api.consent(kind, on); await onSaved(); } finally { setNext(null); }
  });
  const on = next ?? value.on;
  return (
    <div className="consent">
      <button type="button" role="switch" aria-checked={on} className="consent-switch" onClick={() => save.run(!on)}><span>{title}</span><i /></button>
      <p className="text-sm text-ink-soft">{text}</p>
      {value.at && next === null && <p className="fresh"><Icon name={value.on ? 'check' : 'x'} className="" /><span>{value.on ? 'Надано' : 'Відкликано'} {date(value.at)}</span></p>}
      {save.error && <p className="field-error" role="alert">Не вдалося зберегти. Спробуйте ще раз.</p>}
    </div>
  );
}

// Прохання, які виконує людина. fields повертає текст для відділу турботи або '' — ще не заповнено
const ASK = {
  change: { title: 'Що змінилося', button: 'Надіслати' },
  card: { title: 'Додати картку', button: 'Надіслати запит', text: "Надішліть запит, і ми зв'яжемося з вами. Картку іншої людини відкриваємо після перевірки документів у клініці." },
  copy: { title: 'Копія ваших даних', button: 'Надіслати запит', text: 'Адміністратор підготує копію й напише вам у Telegram, як її отримати.' },
  delete: { title: 'Видалити дані кабінету', button: 'Надіслати запит на видалення', cancel: 'Залишити', text: 'Ми закриємо вхід і видалимо згоди та налаштування кабінету. Медична картка лишиться в клініці.' },
};
const CHANGES = ['Телефон', 'Прізвище', 'Інше'].map((x) => ({ value: x, label: x }));

function AskSheet({ kind, onClose }) {
  const { api, card } = useCab();
  const a = ASK[kind];
  const [f, setF] = useState({ what: 'Телефон', text: '', name: '', born: '' });
  const [sent, setSent] = useState(false);
  const key = useRequestKey();
  const set = (patch) => setF((old) => ({ ...old, ...patch }));
  const text = kind === 'change' ? f.text.trim() && `${f.what}. ${f.text.trim()}` : kind === 'card' ? f.name.trim() && [f.name.trim(), f.born.trim()].filter(Boolean).join(', ') : '';
  const missing = (kind === 'change' || kind === 'card') && !text;
  const send = useAction(async () => {
    const body = { kind, card: kind === 'change' ? card.id : '', text };
    await api.askTeam({ ...body, request_id: key(body) });
    setSent(true);
  });
  if (sent) {
    return (
      <Sheet title="Запит передано" onClose={onClose}>
        <p>Відповідь прийде в «Повідомлення» і в Telegram.</p>
        <button type="button" className="btn-secondary" onClick={onClose}>Закрити</button>
      </Sheet>
    );
  }
  return (
    <Sheet title={a.title} onClose={onClose}>
      {a.text && <p>{a.text}</p>}
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (!missing) send.run(); }}>
        {kind === 'change' && (
          <>
            <Radios label="Що змінилося" value={f.what} onChange={(what) => set({ what })} options={CHANGES} />
            <div>
              <label className="field-label" htmlFor="ask-text">Напишіть, як правильно</label>
              <textarea id="ask-text" className="field !h-24 py-3" maxLength={450} value={f.text} onChange={(e) => set({ text: e.target.value })} aria-describedby="ask-hint" />
              <p id="ask-hint" className="field-hint">Дані змінить адміністратор після перевірки.</p>
            </div>
          </>
        )}
        {kind === 'card' && (
          <>
            <div><label className="field-label" htmlFor="ask-name">Ім'я та прізвище</label><input id="ask-name" className="field" maxLength={200} value={f.name} onChange={(e) => set({ name: e.target.value })} /></div>
            <div><label className="field-label" htmlFor="ask-born">Дата народження</label><input id="ask-born" className="field" placeholder="ДД.ММ.РРРР" inputMode="numeric" maxLength={20} value={f.born} onChange={(e) => set({ born: e.target.value })} /></div>
          </>
        )}
        {send.error && <Note tone="error" icon="x-circle" title="Не вдалося надіслати">Спробуйте ще раз або зателефонуйте нам.</Note>}
        <div className="grid gap-2">
          <Busy busy={send.busy} type="submit" disabled={missing}>{a.button}</Busy>
          {a.cancel && <button type="button" className="btn-secondary" onClick={onClose}>{a.cancel}</button>}
        </div>
      </form>
    </Sheet>
  );
}

function DetachSheet({ card, onClose }) {
  const { api, reload } = useCab();
  const detach = useAction(async () => { await api.detach(card.id); onClose(); await reload(); });
  return (
    <Sheet title="Прибрати картку" onClose={onClose}>
      <p>Кабінет і бот більше не показуватимуть картку «{card.name}» і не нагадуватимуть про її візити. Щоб повернути картку, надішліть запит «Додати картку».</p>
      {detach.error && <Note tone="error" icon="x-circle" title="Не вдалося прибрати картку">Спробуйте ще раз або зателефонуйте нам.</Note>}
      <div className="grid gap-2">
        <Busy busy={detach.busy} busyText="Прибираємо" onClick={detach.run}>Прибрати з кабінету</Busy>
        <button type="button" className="btn-secondary" onClick={onClose}>Залишити</button>
      </div>
    </Sheet>
  );
}

function CardData({ card, onAsk, onDetach }) {
  const rows = [["Ім'я", card.name], ['Дата народження', card.birthday], ['Телефон', card.phone], ['Номер картки', card.code]].filter((r) => r[1]);
  const whose = genitive(card.first);
  return (
    <section className="cab-block">
      <h2 className="cab-h2">{card.child && whose ? `Дані картки ${whose}` : 'Дані картки'}</h2>
      <div className="cab-card">
        <dl className="cab-kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <button type="button" className="btn-secondary" onClick={() => onAsk('change')}>Повідомити про зміну</button>
        {card.child && <button type="button" className="btn-secondary" onClick={() => onDetach(card)}>Прибрати картку з кабінету</button>}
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
  const [sheet, setSheet] = useState(null);
  const [detaching, setDetaching] = useState(null);
  const closed = data.cards.filter((c) => c.closed);
  return (
    <main className="cab-main">
      <h1 className="cab-title">Профіль і родина</h1>
      <div className="cab-cols">
        <div className="cab-stack">
          <section className="cab-block">
            <h2 className="cab-h2">Картки родини</h2>
            <PersonList cards={data.cards} current={card.id} onPick={(id) => { setCard(id); go('home'); }} />
            {closed.map((c) => <AdultNote key={c.id} card={c} />)}
            <button type="button" className="btn-secondary" onClick={() => setSheet('card')}><Icon name="user-plus" />Додати картку</button>
          </section>
          {!card.closed && <CardData card={card} onAsk={setSheet} onDetach={setDetaching} />}
        </div>
        <div className="cab-stack">
          {profile.error && <Failed title="Не вдалося показати згоди та входи" onRetry={profile.reload} />}
          {!profile.data && !profile.error && <Skeleton />}
          {profile.data && (
            <>
              <section className="cab-block">
                <h2 className="cab-h2">Згоди</h2>
                {CONSENTS.map(([kind, title, text]) => <Consent key={kind} kind={kind} title={title} text={text} value={profile.data.consents[kind]} onSaved={profile.reload} />)}
              </section>
              <Sessions list={profile.data.sessions} onEnded={profile.reload} onLogout={onLogout} />
            </>
          )}
          <section className="cab-block">
            <h2 className="cab-h2">Ваші дані</h2>
            <div className="cab-card">
              <button type="button" className="btn-secondary" onClick={() => setSheet('copy')}><Icon name="download" />Отримати копію даних</button>
              <button type="button" className="btn-secondary" onClick={() => setSheet('delete')}>Видалити дані кабінету</button>
            </div>
          </section>
        </div>
      </div>
      {sheet && <AskSheet kind={sheet} onClose={() => setSheet(null)} />}
      {detaching && <DetachSheet card={detaching} onClose={() => setDetaching(null)} />}
    </main>
  );
}
