import { useState } from 'react';
import { Leaf, Busy, Icon, Note, Radios } from '../components/ui.jsx';
import { VisitInfo } from '../components/Visit.jsx';
import { When } from '../components/When.jsx';
import { useCab, useRequestKey } from '../lib/cab.js';
import { tel } from '../lib/clinic.js';
import { useAction } from '../lib/hooks.js';
import { askedText, REASONS, sentLines } from '../lib/visits.js';
import { Back } from './VisitPage.jsx';

const Row = ({ visit, tag }) => (
  <div className="visit-list"><div className="visit-row hover:!bg-paper"><Leaf at={visit.start} small /><VisitInfo visit={visit} tag={tag} /></div></div>
);

const PROBLEM = {
  changed: ['attention', 'refresh-cw', 'Запис щойно змінився', 'Перевірте час угорі. Якщо запит ще потрібен, надішліть його ще раз.'],
  asked: ['attention', 'phone', 'Запит уже опрацьовують', "Адміністратор уже взяв його в роботу. Щоб щось змінити, зателефонуйте нам."],
};

export function Move({ visit: v }) {
  const { api, data, reload } = useCab();
  const [form, setForm] = useState(() => ({ action: 'move', reason: null, days: [], part: null, comment: '', ...v.asked }));
  const [sent, setSent] = useState(null);
  const key = useRequestKey();
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const cancel = form.action === 'cancel';
  const tag = data.cards.find((c) => c.id === v.card)?.child;

  const send = useAction(async () => {
    const body = { action: form.action, reason: form.reason || null, days: cancel ? [] : form.days, part: cancel ? null : form.part || null, comment: form.comment.trim() };
    try {
      await api.ask(v, { ...body, request_id: key(body) });
      setSent({ body, visit: { ...v, asked: body } });
      window.scrollTo(0, 0);
    } finally {
      await reload();
    }
  });

  if (sent) {
    return (
      <main className="cab-main"><div className="cab-form">
        <h1 className="sr-only">Запит передано</h1>
        <Note tone="info" icon="send" title="Запит передано">{askedText(sent.visit)}</Note>
        <Row visit={v} tag={tag} />
        <section className="cab-card"><h2 className="text-h3">Що ви передали</h2>{sentLines(sent.body).map((l) => <p key={l} className="[overflow-wrap:anywhere]">{l}</p>)}</section>
        <a className="btn-secondary" href="#/home">На головну</a>
      </div></main>
    );
  }
  const problem = send.error && PROBLEM[send.error.code];
  if (!v.canAsk && !problem) {
    return (
      <main className="cab-main"><div className="cab-form">
        <Back href={`#/visits/${encodeURIComponent(v.id)}`}>До візиту</Back>
        <h1 className="cab-title">Перенести або скасувати</h1>
        <Row visit={v} tag={tag} />
        <Note icon="phone" title="Зараз це можна зробити лише телефоном" action={<a className="btn-secondary btn-sm" href={tel(data.clinic.phone)}><Icon name="phone" />Подзвонити</a>}>
          {v.asked ? 'Адміністратор уже опрацьовує ваш запит.' : 'Зателефонуйте нам, і ми допоможемо.'}
        </Note>
      </div></main>
    );
  }
  return (
    <main className="cab-main">
      <form className="cab-form" onSubmit={(e) => { e.preventDefault(); send.run(); }}>
        <Back href={`#/visits/${encodeURIComponent(v.id)}`}>До візиту</Back>
        <h1 className="cab-title">{cancel ? 'Скасувати візит' : 'Перенести візит'}</h1>
        <Row visit={v} tag={tag} />
        <Radios label="Що зробити" value={form.action} onChange={(action) => set({ action })} options={[{ value: 'move', label: 'Перенести' }, { value: 'cancel', label: 'Скасувати' }]} />
        <div className="grid gap-3">
          <h2 className="text-h3">Причина <span className="font-medium text-ink-soft">(необов'язково)</span></h2>
          <Radios label="Причина" optional value={form.reason} onChange={(reason) => set({ reason })} options={REASONS.map(([value, label]) => ({ value, label }))} />
        </div>
        {!cancel && <When days={form.days} part={form.part} onChange={set} />}
        <Comment value={form.comment} onChange={(comment) => set({ comment })} />
        {problem && <Note tone={problem[0]} icon={problem[1]} title={problem[2]}>{problem[3]}</Note>}
        {send.error && !problem && <Unsent phone={data.clinic.phone} />}
        <Busy busy={send.busy} type="submit" onClick={undefined}>{send.error ? 'Надіслати ще раз' : 'Надіслати запит'}</Busy>
      </form>
    </main>
  );
}

export function Comment({ value, onChange, label = 'Коментар' }) {
  return (
    <div>
      <label className="field-label" htmlFor="comment">{label} <span className="font-medium text-ink-soft">(необов'язково)</span></label>
      <textarea id="comment" className="field !h-24 py-3" maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
export const Unsent = ({ phone, children = 'Усе заповнене збережено. Спробуйте ще раз або зателефонуйте нам.' }) => (
  <Note tone="error" icon="x-circle" title="Не вдалося надіслати запит" action={<a className="btn-secondary btn-sm" href={tel(phone)}><Icon name="phone" />Подзвонити</a>}>{children}</Note>
);
