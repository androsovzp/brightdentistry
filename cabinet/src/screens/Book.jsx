import { useCallback, useState } from 'react';
import { PersonList, personIndex } from '../components/People.jsx';
import { Busy, Icon, Note, Out, Radios } from '../components/ui.jsx';
import { When } from '../components/When.jsx';
import { useCab, useRequestKey } from '../lib/cab.js';
import { useAction, useLive } from '../lib/hooks.js';
import { wishText } from '../lib/visits.js';
import { Comment, Unsent } from './Move.jsx';
import { Back } from './VisitPage.jsx';

export function Book() {
  const { api, data, card, bot } = useCab();
  const doctors = useLive(useCallback(() => api.doctors(), [api]));
  const [form, setForm] = useState({ card: card.id, doctor: null, days: [], part: null, via: 'chat', comment: '' });
  const [sent, setSent] = useState(null);
  const key = useRequestKey();
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const open = data.cards.filter((c) => !c.closed);
  const list = doctors.data?.doctors || [];
  const noPhone = form.via === 'call' && !data.callPhone;

  const send = useAction(async () => {
    const body = { ...form, comment: form.comment.trim() };
    const { offhours } = await api.book({ ...body, request_id: key(body) });
    setSent({ ...body, offhours });
    window.scrollTo(0, 0);
  });

  if (sent) {
    const who = data.cards.find((c) => c.id === sent.card);
    const doctor = list.find((d) => d.id === sent.doctor);
    return (
      <main className="cab-main"><div className="cab-form">
        <h1 className="sr-only">Запит передано</h1>
        <Note tone="info" icon="send" title="Запит передано">
          {sent.via === 'call' ? `Ми зателефонуємо вам на ${data.callPhone}.` : 'Ми підберемо час і напишемо вам у Telegram.'} Візит з'явиться тут, коли ми його узгодимо.{sent.offhours && ` ${sent.offhours}`}
        </Note>
        <section className="cab-card">
          <h2 className="text-h3">Що ви передали</h2>
          {who && <p><span className="person-tag" data-person={personIndex(data.cards, who.id)}>{who.first}</span></p>}
          <p>{doctor ? `Лікар: ${doctor.name}.` : 'Допоможіть обрати лікаря.'} {wishText(sent)}</p>
          {sent.comment && <p className="[overflow-wrap:anywhere]">Коментар: {sent.comment}</p>}
        </section>
        <a className="btn-secondary" href="#/home">На головну</a>
      </div></main>
    );
  }
  return (
    <main className="cab-main">
      <form className="cab-form" onSubmit={(e) => { e.preventDefault(); if (!noPhone) send.run(); }}>
        <Back href="#/visits">Усі візити</Back>
        <div className="grid gap-1"><h1 className="cab-title">Записатися на візит</h1><p>Залиште побажання, а ми підберемо час і відповімо. Вільні години тут не показуємо.</p></div>
        {open.length > 1 && (
          <div className="grid gap-3"><h2 className="text-h3">Кого записуємо</h2><PersonList cards={open} current={form.card} label="Кого записуємо" onPick={(id) => set({ card: id })} /></div>
        )}
        <div className="grid gap-3">
          <h2 className="text-h3">До кого</h2>
          <Radios
            label="Лікар" className="grid gap-2" pick="!justify-start !px-4 !text-left" value={form.doctor} onChange={(doctor) => set({ doctor })}
            options={[{ value: null, label: 'Допоможіть обрати', hint: 'Розкажіть, що турбує, і ми підберемо лікаря' }, ...list.map((d) => ({ value: d.id, label: d.name, hint: d.specialty }))]}
          />
          {doctors.error && <p className="text-sm text-ink-soft">Список лікарів не завантажився. Напишіть ім'я лікаря в коментарі.</p>}
        </div>
        <When days={form.days} part={form.part} onChange={set} />
        <div className="grid gap-3">
          <h2 className="text-h3">Як з вами зв'язатися</h2>
          <Radios label="Спосіб зв'язку" value={form.via} onChange={(via) => set({ via })} options={[{ value: 'chat', label: 'Напишіть у Telegram' }, { value: 'call', label: 'Зателефонуйте' }]} />
          {form.via === 'call' && data.callPhone && <p className="text-sm text-ink-soft">Зателефонуємо на {data.callPhone}.</p>}
          {noPhone && (
            <Note icon="phone" title="Ми ще не знаємо ваш номер" action={bot && <Out className="btn-secondary btn-sm" href={`${bot}?start=connect`}><Icon name="send" />Поділитися номером</Out>}>
              Поділіться ним у боті або оберіть відповідь у Telegram.
            </Note>
          )}
        </div>
        <Comment value={form.comment} onChange={(comment) => set({ comment })} />
        {send.error && <Unsent phone={data.clinic.phone} />}
        <Busy busy={send.busy} type="submit" disabled={noPhone}>{send.error ? 'Надіслати ще раз' : 'Надіслати запит'}</Busy>
      </form>
    </main>
  );
}
