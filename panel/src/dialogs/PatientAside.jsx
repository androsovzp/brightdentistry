import { useState } from 'react';
import { AlertTriangle, Check, Copy, Contact, Link2, Phone, X } from 'lucide-react';
import { Avatar, ReminderBadge } from '../components/ui.jsx';
import { formatMoment, formatTime, formatVisit } from '../lib/time.js';
import { eventText } from './Conversation.jsx';

const SHORT_HISTORY = 4;
const tel = (phone) => `tel:${phone.replace(/\s/g, '')}`;

function Reach({ ok, children }) {
  const Icon = ok ? Check : X;
  return <span className={ok ? 'reach-yes' : 'reach-no'}><Icon size={14} aria-hidden="true" />{children}</span>;
}

export function PatientAside({ dialog, snap, staffById, now, narrow, notify }) {
  const [all, setAll] = useState(false);
  const { patient: p } = dialog;
  const events = dialog.items.filter((i) => i.dir === 'event');
  const shown = all ? events : events.slice(-SHORT_HISTORY);

  const copy = async (phone) => {
    try {
      await navigator.clipboard.writeText(phone.replace(/\s/g, ''));
      notify({ text: 'Номер скопійовано' });
    } catch {
      notify({ text: 'Браузер не дозволив копіювати. Виділіть номер вручну' });
    }
  };

  return (
    <div className="grid content-start gap-3.5 p-4">
      <div className="flex items-center gap-2.5">
        <Avatar name={p.name} className="avatar-lg" />
        <div className="min-w-0">
          <h2 className="break-words text-base font-extrabold leading-tight">{p.name}</h2>
          <p className="text-small tabular-nums text-ink-muted">{p.card ? [`Картка ${p.card}`, p.birthday].filter(Boolean).join(' · ') : `Telegram ${p.username || ''}`}</p>
        </div>
      </div>

      <div className="reach">
        <Reach ok={!p.blocked}>{p.blocked ? 'Telegram заблоковано' : 'Telegram'}</Reach>
        <Reach ok={p.linked}>{p.linked ? "Картку прив'язано" : "Картку не прив'язано"}</Reach>
        <Reach ok={!p.blocked}>{p.blocked ? 'Писати не можна' : 'Можна написати'}</Reach>
      </div>

      {(p.blocked && p.phones[0]) || p.patientId ? (
        <div className="flex flex-wrap gap-2">
          {p.blocked && p.phones[0] && <a className="btn-primary btn-xs" href={tel(p.phones[0])}><Phone size={16} aria-hidden="true" />Подзвонити</a>}
          {p.patientId && <a className="btn-secondary btn-xs" href={`#/patients/${encodeURIComponent(p.patientId)}`}><Contact size={16} aria-hidden="true" />Картка пацієнта</a>}
        </div>
      ) : null}
      {!p.linked && (
        <p className="flex gap-2 rounded-thumb bg-status-attention-soft p-3 text-small font-bold text-status-attention-ink">
          <Link2 size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>Картку ClinicCards ще не визначено. Якщо людина поділилася номером, запит чекає в <a className="underline" href="#/patients/requests">«Пацієнти → Запити на прив&apos;язку»</a>. Іншу картку поки прив&apos;язують у боті.</span>
        </p>
      )}

      <dl className="kv">
        <dt className={narrow ? 'self-center' : undefined}>Телефон</dt>
        <dd>
          {p.phones.length === 0 && <span className="flex items-start gap-1 text-status-attention"><AlertTriangle size={16} aria-hidden="true" className="mt-px shrink-0" />{p.card ? 'немає в ClinicCards' : 'невідомий'}</span>}
          {p.phones.map((phone) => (narrow
            ? <a key={phone} className="phone-link -ml-1 min-h-control" href={tel(phone)}>{phone}<Phone size={14} aria-hidden="true" /><span className="sr-only">Подзвонити</span></a>
            : <button key={phone} type="button" className="phone-link -ml-1" title="Скопіювати номер" onClick={() => copy(phone)}>{phone}<Copy size={14} aria-hidden="true" /><span className="sr-only">Скопіювати</span></button>))}
        </dd>
        <dt>Візит</dt>
        <dd>
          {p.visit ? formatVisit(p.visit.at) : 'не заплановано'}
          {p.visit?.who && <span className="block text-small font-medium text-ink-soft">Пацієнт: {p.visit.who}</span>}
          {p.visit && <span className="block text-small font-medium text-ink-soft">{p.visit.doctor}</span>}
          {p.visit && <span className="block text-small font-medium text-ink-soft">ClinicCards: {p.visit.status}</span>}
          {p.visit && snap.staleCards && <span className="flex items-center gap-1 text-micro text-status-attention"><AlertTriangle size={14} aria-hidden="true" />станом на {formatTime(snap.cardsUpdatedAt)}</span>}
        </dd>
        {p.reminder && <><dt className="col-span-2">Відповідь на нагадування</dt><dd className="col-span-2 mb-1"><ReminderBadge status={p.reminder} /></dd></>}
        <dt>Зв&apos;язок</dt><dd>{p.preferred || 'не вказано'}</dd>
        {p.alsoWritesFor && <><dt className="col-span-2">Пише також за іншого пацієнта</dt><dd className="col-span-2 mb-1">{p.alsoWritesFor}</dd></>}
        <dt>Джерело</dt><dd>{dialog.source || 'невідомо'}</dd>
      </dl>

      {p.tags.length > 0 && <div className="flex flex-wrap gap-1.5">{p.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div>}

      {events.length > 0 && (
        <div>
          <p className="mb-1 text-micro text-ink-muted">Історія розмови</p>
          <ul className="timeline">
            {shown.map((e) => {
              const [Icon, text] = eventText(e, { meId: snap.meId, staffById });
              return (
                <li key={e.id}>
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-surface-app text-ink-soft"><Icon size={14} aria-hidden="true" /></span>
                  <span className="min-w-0 self-center">{text}</span>
                  <time className="self-center">{formatMoment(e.at, now)}</time>
                </li>
              );
            })}
          </ul>
          {events.length > SHORT_HISTORY && <button type="button" className="btn-ghost btn-xs -ml-3" onClick={() => setAll(!all)}>{all ? 'Згорнути' : `Показати всю історію · ${events.length}`}</button>}
        </div>
      )}
    </div>
  );
}
