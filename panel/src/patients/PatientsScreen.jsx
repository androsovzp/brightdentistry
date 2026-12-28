import { useCallback, useEffect, useId, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, FlaskConical, Link2, Lock, MessageCircle, Phone, Plus, RefreshCw, Search, Settings, Star, Trash2, Unlock, X,
} from 'lucide-react';
import { Confirm, EmptyState, Modal, ReminderBadge } from '../components/ui.jsx';
import { cabinetQuestion, cabinetRow } from '../lib/cabinet.js';
import { careQuestion, careRow } from '../lib/plan.js';
import { useLoad } from '../lib/hooks.js';
import { plural } from '../lib/plural.js';
import { reminderReasons, TESTER_NOTE, testerAction } from '../lib/settings.js';
import {
  canAsk, CHANNEL_LABEL, CHANNELS, dialogOf, formatBirthday, NOTE_MAX, pageCount, reach, RELATION, requestHint, sameTag, TAG_MAX, tagError,
  SURVEY_STATE, TIME_MAX, viewOf, visitDate,
} from '../lib/patients.js';
import { formatMoment } from '../lib/time.js';
import { PlanEditor, PlansCard } from './PlanEditor.jsx';

const tel = (phone) => `tel:${phone.replace(/\s/g, '')}`;
const copy = (text) => navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('браузер не дає копіювати'));

function Failed({ error, onRetry, title }) {
  return (
    <EmptyState icon={AlertTriangle} title={title} action={<button type="button" className="btn-secondary btn-xs" onClick={onRetry}><RefreshCw size={16} aria-hidden="true" />Спробувати ще раз</button>}>
      {error.message}
    </EmptyState>
  );
}

// #/patients — пошук, #/patients/requests — запити на прив'язку, #/patients/<id> — картка
export function PatientsScreen({ api, snap, route, navigate, notify, now }) {
  const { view, id, plan } = viewOf(route);
  const card = view === 'card' || view === 'plan';
  // Пошук живе тут, а не в списку: повернувшись із картки, людина бачить ті самі результати
  const [search, setSearch] = useState({ q: '', tag: null, page: 0 });
  const requests = snap.linkRequests || 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!card && (
        <div className="tabs" role="tablist" aria-label="Пацієнти">
          <a className="tab" role="tab" href="#/patients" aria-selected={view === 'search'}><Search size={16} aria-hidden="true" />Пошук</a>
          <a className="tab" role="tab" href="#/patients/requests" aria-selected={view === 'requests'}>
            <Link2 size={16} aria-hidden="true" />Запити на прив&apos;язку{requests > 0 && <span className="counter">{requests}</span>}
          </a>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-content gap-4 p-4 max-md:p-3">
          {view === 'search' && <SearchView api={api} search={search} setSearch={setSearch} />}
          {view === 'requests' && <RequestsView api={api} snap={snap} notify={notify} now={now} />}
          {card && <CardView key={id} api={api} id={id} plan={plan} snap={snap} navigate={navigate} notify={notify} now={now} />}
        </div>
      </div>
    </div>
  );
}

// ── Пошук ──────────────────────────────────────────────────
function SearchView({ api, search, setSearch }) {
  const [text, setText] = useState(search.q);
  useEffect(() => {
    const t = setTimeout(() => { if (text.trim() !== search.q) setSearch((s) => ({ ...s, q: text.trim(), page: 0 })); }, 350);
    return () => clearTimeout(t);
  }, [text, search.q, setSearch]);
  const load = useCallback(() => api.patients(search), [api, search]);
  const [{ data, error, loading }, reload] = useLoad(load);

  if (!data) return error ? <Failed error={error} onRetry={reload} title="Не вдалося завантажити пацієнтів" /> : <Skeleton rows={8} />;
  const pages = pageCount(data.total);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[16rem] flex-1">
          <span className="sr-only">Пошук пацієнта</span>
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
          <input
            type="search" className="field w-full pl-9" value={text} maxLength={64} autoComplete="off"
            placeholder="Прізвище, ім'я, телефон або номер картки" onChange={(e) => setText(e.target.value)}
          />
        </label>
        <select
          className="select-btn max-md:flex-1" aria-label="Тег" data-active={Boolean(search.tag)} value={search.tag ?? ''}
          onChange={(e) => setSearch((s) => ({ ...s, tag: e.target.value ? Number(e.target.value) : null, page: 0 }))}
        >
          <option value="">Усі теги</option>
          {data.tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>
      {error && <p className="flex items-center gap-1.5 text-small font-bold text-status-error" role="alert"><AlertTriangle size={16} aria-hidden="true" />Не вдалося оновити: {error.message}</p>}

      <div className={`grid gap-3 transition-opacity duration-base ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
        <p className="text-small text-ink-soft" role="status">
          {data.q || data.tag ? `Знайдено ${plural(data.total, 'картку', 'картки', 'карток')}` : `Усього ${plural(data.total, 'картка', 'картки', 'карток')}`}
          {data.tgOnly.length > 0 && ` і ${data.tgOnly.length} без картки`}
        </p>
        {data.rows.length > 0 ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th scope="col">Пацієнт</th><th scope="col">Телефон</th><th scope="col">Народження</th><th scope="col">Зв&apos;язок</th></tr></thead>
              <tbody>
                {data.rows.map((p) => (
                  <tr key={p.id}>
                    <td className="py-1.5">
                      <a href={`#/patients/${encodeURIComponent(p.id)}`} className="text-row-strong hover:text-pink-800 hover:underline">{p.name}</a>
                      <span className="flex flex-wrap items-center gap-1.5 text-micro text-ink-muted">
                        {p.code && <span className="tabular-nums">Картка {p.code}</span>}
                        {p.tags.map((t) => <span key={t.id} className="tag">{t.name}</span>)}
                      </span>
                    </td>
                    <td className="num">{p.phones.join(', ') || '—'}</td>
                    <td className="num">{formatBirthday(p.birthday) || '—'}</td>
                    <td><ReachIcons p={p} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : !data.tgOnly.length && <p className="text-small text-ink-muted">Нічого не знайдено. Пацієнтів з ClinicCards оновлюємо щоночі: нову картку може бути ще не видно.</p>}

        {pages > 1 && (
          <div className="flex items-center justify-end gap-2 text-small text-ink-soft">
            <button type="button" className="btn-secondary btn-xs" disabled={data.page === 0} onClick={() => setSearch((s) => ({ ...s, page: s.page - 1 }))}>
              <ChevronLeft size={16} aria-hidden="true" />Назад
            </button>
            <span className="tabular-nums">Сторінка {data.page + 1} з {pages}</span>
            <button type="button" className="btn-secondary btn-xs" disabled={data.page + 1 >= pages} onClick={() => setSearch((s) => ({ ...s, page: s.page + 1 }))}>
              Далі<ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
        )}

        {data.tgOnly.length > 0 && (
          <section className="grid gap-2">
            <h2 className="text-body-strong">З Telegram, без картки</h2>
            <p className="text-small text-ink-soft">Ці люди відкривали бота, але картку ClinicCards до них ще не прив&apos;язано.</p>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {data.tgOnly.map((u) => (
                <li key={u.id}>
                  <a href={`#/patients/${u.id}`} className="flex flex-col rounded-thumb border border-ink-line bg-surface-panel px-3 py-2 hover:bg-surface-hover">
                    <span className="text-row-strong">{u.name}</span>
                    <span className="text-micro text-ink-muted">{[u.username, u.phone, u.canWrite ? null : 'заблокував бота'].filter(Boolean).join(' · ') || 'Telegram'}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

// Три ознаки в рядку таблиці: значок + підказка, а для читача екрана — словами
function ReachIcons({ p }) {
  return (
    <span className="flex items-center gap-1">
      {reach(p).map((r) => {
        const Icon = r.ok ? Check : X;
        return (
          <span key={r.key} title={r.ok ? r.yes : r.no} className={`inline-flex h-6 items-center gap-0.5 rounded-md px-1 text-micro font-bold ${r.ok ? 'bg-status-success-soft text-status-success' : 'bg-status-done-soft text-ink-muted'}`}>
            <Icon size={12} aria-hidden="true" /><span aria-hidden="true">{{ telegram: 'TG', linked: 'Картка', canWrite: 'Писати' }[r.key]}</span>
            <span className="sr-only">{r.ok ? r.yes : r.no}</span>
          </span>
        );
      })}
    </span>
  );
}

// ── Картка ─────────────────────────────────────────────────
function CardView({ api, id, plan, snap, navigate, notify, now }) {
  const load = useCallback(() => api.patient(id), [api, id]);
  const [{ data: p, error }, reload] = useLoad(load);
  const [invite, setInvite] = useState(null);

  const act = async (fn, done) => {
    try {
      await fn();
      if (done) notify({ text: done });
    } catch (e) {
      notify({ text: `Не вдалося: ${e.message}` });
    }
    reload();
  };
  const back = <button type="button" className="btn-ghost btn-xs justify-self-start" onClick={() => navigate('patients')}><ArrowLeft size={16} aria-hidden="true" />Назад</button>;

  if (!p) {
    return error
      ? <>{back}<Failed error={error} onRetry={reload} title={error.detail === 'patient' ? 'Картку не знайдено' : 'Не вдалося відкрити картку'} /></>
      : <Skeleton rows={4} />;
  }
  if (plan && p.plans) return <PlanEditor api={api} p={p} planId={plan} snap={snap} navigate={navigate} notify={notify} now={now} onChanged={reload} />;
  const dialog = dialogOf(p);
  const makeInvite = async () => {
    try { setInvite(await api.invite(p.id)); } catch (e) { notify({ text: `Не вдалося створити посилання: ${e.message}` }); }
  };

  return (
    <>
      {back}
      <div className="flex flex-wrap items-start gap-3">
        <div className="mr-auto min-w-0">
          <h2 className="text-h3 font-extrabold">{p.name}</h2>
          <p className="text-small tabular-nums text-ink-muted">
            {p.kind === 'card' ? [p.code && `Картка ${p.code}`, formatBirthday(p.birthday)].filter(Boolean).join(' · ') : `Telegram ${p.username || ''}`}
          </p>
        </div>
        {dialog && <a className="btn-secondary btn-xs" href={`#/dialogs/${dialog}`}><MessageCircle size={16} aria-hidden="true" />Відкрити розмову</a>}
        {p.kind === 'card' && <button type="button" className="btn-primary btn-xs" onClick={makeInvite}><Link2 size={16} aria-hidden="true" />Запросити в бот</button>}
      </div>
      {p.missing && <p className="flex items-center gap-1.5 rounded-thumb bg-status-attention-soft px-3 py-2 text-small font-bold text-status-attention-ink"><AlertTriangle size={16} aria-hidden="true" />Цієї картки вже немає в ClinicCards: можливо, її об&apos;єднали з іншою або перенесли в архів.</p>}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="grid gap-4">
          <Contacts p={p} notify={notify} />
          <Reminders p={p} snap={snap} onTester={(on) => act(() => api.setTester(p.id, on), on ? 'Додано в тест' : 'Прибрано з тесту')} />
          {p.chats.some((c) => c.cabinet) && <Cabinet p={p} now={now} onSwitch={(chat, open) => act(() => api.setCabinet(p.id, chat, open), open ? 'Доступ відкрито' : 'Доступ закрито')}
            onCare={(chat, open) => act(() => api.setCare(p.id, chat, open), open ? 'Лікування відкрито' : 'Лікування закрито')} />}
          {p.kind === 'card' && <Preferred key={`${p.preferred.channel}${p.preferred.time}`} p={p} onSave={(v) => act(() => api.setContact(p.id, v), 'Зручний зв\'язок збережено')} />}
          {p.kind === 'card' && <Tags p={p} head={snap.role === 'head'} onChange={(change, done) => act(() => api.setTag(p.id, change), done)} />}
        </div>
        {p.kind === 'card' ? (
          <div className="grid gap-4">
            <Visits p={p} now={now} onSurvey={(v) => act(() => api.sendSurvey(p.id, v.id), 'Анкету надіслано')} />
            {p.plans && <PlansCard p={p} now={now} Card={Card} />}
            <Notes p={p} now={now} onAdd={(text) => act(() => api.addNote(p.id, text), 'Нотатку збережено')} onDelete={(noteId) => act(() => api.deleteNote(p.id, noteId), 'Нотатку видалено')} />
          </div>
        ) : (
          <Card title="Картка ClinicCards">
            <p className="text-small text-ink-soft">Картку до цієї людини ще не прив&apos;язано.</p>
            {p.openRequest
              ? <a className="btn-primary btn-xs justify-self-start" href="#/patients/requests"><Link2 size={16} aria-hidden="true" />Є запит на прив&apos;язку</a>
              : <p className="text-small text-ink-soft">Знайдіть картку в пошуку й надішліть пацієнтові запрошення в бот, або прив&apos;яжіть чат у боті: картка → «🔗 Прив&apos;язати чат».</p>}
          </Card>
        )}
      </div>

      {invite && (
        <Modal title="Запрошення в бот" onClose={() => setInvite(null)}>
          <p className="text-row text-ink-soft">Надішліть посилання пацієнтові звичним каналом (SMS, Viber). Воно одноразове й діє {invite.hours} год. Пацієнт відкриє бота, і картку буде підключено.</p>
          <p className="break-all rounded-thumb border border-ink-line bg-surface-app px-3 py-2 font-mono text-small">{invite.link}</p>
          <div className="confirm-actions">
            <button type="button" className="btn-secondary btn-xs" onClick={() => setInvite(null)}>Закрити</button>
            <button type="button" className="btn-primary btn-xs" onClick={async () => {
              try { await copy(invite.link); notify({ text: 'Посилання скопійовано' }); setInvite(null); } catch (e) { notify({ text: `Не вдалося скопіювати: ${e.message}` }); }
            }}><Copy size={16} aria-hidden="true" />Скопіювати</button>
          </div>
        </Modal>
      )}
    </>
  );
}

function Card({ title, children, aside }) {
  return (
    <section className="grid content-start gap-3 rounded-card border border-ink-line bg-surface-panel p-4 max-md:p-3">
      <div className="flex flex-wrap items-center gap-2"><h3 className="mr-auto text-body-strong">{title}</h3>{aside}</div>
      {children}
    </section>
  );
}

function Contacts({ p, notify }) {
  const copyPhone = async (phone) => {
    try { await copy(phone.replace(/\s/g, '')); notify({ text: 'Номер скопійовано' }); } catch (e) { notify({ text: `Не вдалося скопіювати: ${e.message}` }); }
  };
  return (
    <Card title="Зв'язок">
      <div className="reach">
        {reach(p).map((r) => {
          const Icon = r.ok ? Check : X;
          return <span key={r.key} className={r.ok ? 'reach-yes' : 'reach-no'}><Icon size={14} aria-hidden="true" />{r.ok ? r.yes : r.no}</span>;
        })}
      </div>
      <dl className="kv">
        <dt>Телефон</dt>
        <dd>
          {p.phones.length === 0 && <span className="text-ink-muted">невідомий</span>}
          {p.phones.map((phone) => (
            <span key={phone} className="flex flex-wrap items-center gap-1">
              <a className="phone-link -ml-1" href={tel(phone)}>{phone}<Phone size={14} aria-hidden="true" /><span className="sr-only">Подзвонити</span></a>
              <button type="button" className="btn-ghost btn-xs btn-square min-h-0 h-7 w-7" title="Скопіювати номер" onClick={() => copyPhone(phone)}><Copy size={14} aria-hidden="true" /><span className="sr-only">Скопіювати {phone}</span></button>
            </span>
          ))}
          {p.kind === 'tg' && p.phones.length > 0 && <span className="block text-micro text-ink-muted">підтверджено в Telegram</span>}
        </dd>
        {p.kind === 'card' && (
          <>
            <dt>Згоди</dt>
            <dd>Сервісні повідомлення: {p.consents.service ? 'так' : 'ні'}<span className="block">Новини та акції: {p.consents.marketing ? 'так' : 'ні'}</span></dd>
          </>
        )}
      </dl>
      {p.chats.length > 0 && (
        <div className="grid gap-1.5">
          <p className="text-micro text-ink-muted">{p.kind === 'card' ? (p.chats.length > 1 ? 'Прив\'язані чати' : 'Прив\'язаний чат') : 'Чат'}</p>
          <ul className="grid gap-1.5">
            {p.chats.map((c, i) => (
              // Telegram ID панелі не віддаємо, а порядок чатів сталий — ключ за порядком
              <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-thumb bg-surface-app px-3 py-2 text-small">
                <span className="font-bold">{c.name}</span>
                {c.username && <span className="text-ink-muted">{c.username}</span>}
                {c.relation && <span className="tag">{RELATION[c.relation]}</span>}
                {c.blocked && <span className="status status-error"><X aria-hidden="true" />заблокував бота</span>}
                {c.dialogId
                  ? <a className="ml-auto font-bold text-pink-800 hover:underline" href={`#/dialogs/${c.dialogId}`}>Розмова</a>
                  : <span className="ml-auto text-micro text-ink-muted">розмови ще не було</span>}
              </li>
            ))}
          </ul>
          {p.kind === 'card' && !p.chats.some((c) => c.dialogId) && p.canWrite && <p className="text-micro text-ink-muted">Написати першим поки можна в боті: картка пацієнта → «✍️ Написати».</p>}
        </div>
      )}
    </Card>
  );
}

// Чи надішле бот нагадування сам, а якщо ні — що саме заважає
function Reminders({ p, snap, onTester }) {
  const why = reminderReasons(p);
  const tester = testerAction(p, { role: snap.role, testMode: snap.testMode });
  const note = snap.testMode && TESTER_NOTE[p.tester];
  return (
    <Card title="Нагадування про візит">
      {why.length === 0
        ? <p className="flex items-center gap-1.5 text-small font-bold text-status-success"><Check size={16} aria-hidden="true" className="shrink-0" />Бот надішле нагадування сам</p>
        : (
          <div className="grid gap-1 text-small">
            <p className="flex items-center gap-1.5 font-bold text-status-attention-ink"><AlertTriangle size={16} aria-hidden="true" className="shrink-0" />Бот не надішле нагадування сам</p>
            <ul className="list-disc pl-6 text-ink-soft">{why.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        )}
      {note && <p className="text-micro text-ink-muted">{note}</p>}
      {(tester || (snap.role === 'head' && p.reminders?.includes('auto_off'))) && (
        <div className="flex flex-wrap gap-2">
          {tester && <button type="button" className="btn-secondary btn-xs" onClick={() => onTester(tester.on)}><FlaskConical size={16} aria-hidden="true" />{tester.label}</button>}
          {snap.role === 'head' && p.reminders?.includes('auto_off') && <a className="btn-secondary btn-xs" href="#/settings"><Settings size={16} aria-hidden="true" />Налаштування</a>}
        </div>
      )}
    </Card>
  );
}

// Хто бачить цю картку в кабінеті «Мій Bright». Доступ у кожної людини свій
function Cabinet({ p, now, onSwitch, onCare }) {
  const [ask, setAsk] = useState(null); // { chat, open, care } — care: лише лікування, а не весь кабінет
  const q = ask && (ask.care ? careQuestion : cabinetQuestion)(ask.chat, ask.open);
  return (
    <Card title="Кабінет пацієнта">
      <ul className="grid gap-1.5">
        {p.chats.map((chat) => [chat, cabinetRow(chat, now), careRow(chat, now)]).filter(([, row]) => row).map(([chat, row, care]) => (
          <li key={chat.cabinet.chat} className="flex flex-wrap items-center gap-2 rounded-thumb bg-surface-app px-3 py-2 text-small">
            <div className="grid min-w-[12rem] flex-1 gap-0.5">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-bold">{row.who}</span>
                <span className={`status ${row.open && chat.cabinet.allowed ? 'status-success' : 'status-done'}`}>{row.open && chat.cabinet.allowed ? <Check aria-hidden="true" /> : <Lock aria-hidden="true" />}{row.status}</span>
              </p>
              {row.lines.map((line) => <p key={line} className="text-ink-soft">{line}</p>)}
            </div>
            {row.action && (
              <button type="button" className="btn-secondary btn-xs" onClick={() => setAsk({ chat, open: row.action.open })}>
                {row.action.open ? <Unlock size={16} aria-hidden="true" /> : <Lock size={16} aria-hidden="true" />}{row.action.label}
                <span className="sr-only">: {chat.name}</span>
              </button>
            )}
            {care && (
              <div className="flex w-full flex-wrap items-center gap-2 border-t border-ink-line pt-2">
                <div className="min-w-[12rem] flex-1">
                  <p className="font-bold">{care.text}</p>
                  {care.note && <p className="text-ink-soft">{care.note}</p>}
                </div>
                {care.action && (
                  <button type="button" className="btn-secondary btn-xs" onClick={() => setAsk({ chat, open: care.action.open, care: true })}>
                    {care.action.open ? <Unlock size={16} aria-hidden="true" /> : <Lock size={16} aria-hidden="true" />}{care.action.label}
                    <span className="sr-only">: {chat.name}</span>
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {ask && <Confirm title={q.title} action={q.action} danger={!ask.open} onClose={() => setAsk(null)} onConfirm={() => (ask.care ? onCare : onSwitch)(ask.chat.cabinet.chat, ask.open)}>{q.text}</Confirm>}
    </Card>
  );
}

function Preferred({ p, onSave }) {
  const [channel, setChannel] = useState(p.preferred.channel);
  const [time, setTime] = useState(p.preferred.time || '');
  const id = useId();
  const changed = channel !== p.preferred.channel || time.trim() !== (p.preferred.time || '');
  return (
    <Card title="Зручний зв'язок">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Канал">
        {CHANNELS.map(([value, label]) => (
          <button key={value} type="button" className="filter-chip" aria-pressed={channel === value} onClick={() => setChannel(channel === value ? null : value)}>{label}</button>
        ))}
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (changed) onSave({ channel, time: time.trim() || null }); }}>
        <label className="min-w-[12rem] flex-1" htmlFor={`${id}-time`}>
          <span className="field-label">Коли зручно</span>
          <input id={`${id}-time`} className="field w-full" value={time} maxLength={TIME_MAX} placeholder="Напр., будні після 18:00" onChange={(e) => setTime(e.target.value)} />
        </label>
        <button type="submit" className="btn-primary btn-xs" disabled={!changed}>Зберегти</button>
      </form>
      {!changed && p.preferred.channel && <p className="text-micro text-ink-muted">Зараз: {[CHANNEL_LABEL[p.preferred.channel], p.preferred.time].filter(Boolean).join(', ')}</p>}
    </Card>
  );
}

function Tags({ p, head, onChange }) {
  const [name, setName] = useState('');
  const free = p.allTags.filter((t) => !p.tags.some((x) => x.id === t.id));
  const problem = name ? tagError(name) : null;
  const add = (e) => {
    e.preventDefault();
    if (!name.trim() || problem) return;
    const known = sameTag(name, p.allTags);
    onChange(known ? { tag: known.id, on: true } : { name: name.trim() }, `Тег «${known?.name || name.trim()}» додано`);
    setName('');
  };
  return (
    <Card title="Теги">
      {p.tags.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {p.tags.map((t) => (
            <li key={t.id} className="tag inline-flex items-center gap-1 pr-1">
              {t.name}
              <button type="button" className="grid h-5 w-5 place-items-center rounded-full hover:bg-surface-hover" title={`Зняти тег «${t.name}»`} onClick={() => onChange({ tag: t.id, on: false }, `Тег «${t.name}» знято`)}>
                <X size={12} aria-hidden="true" /><span className="sr-only">Зняти тег {t.name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-small text-ink-muted">Тегів немає.</p>}
      {free.length > 0 && (
        <select className="select-btn justify-self-start" aria-label="Додати тег" value="" onChange={(e) => { const t = free.find((x) => x.id === Number(e.target.value)); if (t) onChange({ tag: t.id, on: true }, `Тег «${t.name}» додано`); }}>
          <option value="">Додати тег…</option>
          {free.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      )}
      {head ? (
        <form className="flex flex-wrap items-start gap-2" onSubmit={add}>
          <div className="min-w-[12rem] flex-1">
            <input className="field w-full" aria-label="Новий тег" aria-invalid={Boolean(problem)} value={name} maxLength={TAG_MAX} placeholder="Новий тег, напр. «VIP»" onChange={(e) => setName(e.target.value)} />
            {problem && <p className="field-error" role="alert">{problem}</p>}
          </div>
          <button type="submit" className="btn-secondary btn-xs" disabled={!name.trim() || Boolean(problem)}><Plus size={16} aria-hidden="true" />Додати</button>
        </form>
      ) : !p.allTags.length && <p className="text-micro text-ink-muted">Нові теги створює головний адміністратор.</p>}
    </Card>
  );
}

function Visits({ p, now, onSurvey }) {
  const { visits } = p;
  const [ask, setAsk] = useState(null); // візит, на який надсилаємо анкету
  const groups = [['Попереду', visits.filter((v) => v.ahead)], ['Минулі', visits.filter((v) => !v.ahead)]].filter(([, list]) => list.length);
  return (
    <Card title="Візити">
      {groups.map(([title, list]) => (
        <section key={title} className="grid gap-1.5">
          <h4 className="text-micro font-bold text-ink-muted">{title}</h4>
          <ul className="grid gap-1.5">
          {list.map((v) => (
            <li key={v.id} className={`grid gap-0.5 rounded-thumb border border-ink-line px-3 py-2 ${v.missing ? 'opacity-60' : ''}`}>
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-bold tabular-nums">{visitDate(v.at, now)}</span>
                <span className="text-small text-ink-soft">{v.statusLabel}</span>
                {v.reminder && <span className="ml-auto"><ReminderBadge status={v.reminder} /></span>}
              </span>
              <span className="text-small text-ink-soft">{v.doctor}{v.missing && ' · зник із ClinicCards'}</span>
              {v.survey && <span className={`text-small ${v.survey === 'failed' ? 'font-bold text-status-attention-ink' : 'text-ink-soft'}`}>{SURVEY_STATE[v.survey]}</span>}
              {canAsk(p, v) && (
                <button type="button" className="btn-secondary btn-xs mt-1 justify-self-start" onClick={() => setAsk(v)}>
                  <Star size={16} aria-hidden="true" />Надіслати анкету<span className="sr-only">: візит {visitDate(v.at, now)}</span>
                </button>
              )}
            </li>
          ))}
          </ul>
        </section>
      ))}
      {!visits.length && <p className="text-small text-ink-muted">За останні 60 днів і наперед візитів немає.</p>}
      <p className="text-micro text-ink-muted">Попереду — від найближчого, до 10; минулі — за 60 днів, від останнього, до 10. Повна історія — у ClinicCards.</p>
      {ask && (
        <Confirm title="Надіслати анкету?" action="Надіслати" onClose={() => setAsk(null)} onConfirm={() => onSurvey(ask)}>
          Бот попросить у Telegram оцінити візит {visitDate(ask.at, now)}. На один візит анкету можна надіслати лише раз.
        </Confirm>
      )}
    </Card>
  );
}

function Notes({ p, now, onAdd, onDelete }) {
  const [text, setText] = useState('');
  const [doomed, setDoomed] = useState(null);
  const id = useId();
  return (
    <Card title="Нотатки команди">
      <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onAdd(text.trim()); setText(''); } }}>
        <label className="sr-only" htmlFor={`${id}-note`}>Нова нотатка</label>
        <textarea id={`${id}-note`} className="field min-h-20 w-full resize-y" value={text} maxLength={NOTE_MAX} placeholder="Домовленості, зручний час, що важливо для розмови" onChange={(e) => setText(e.target.value)} />
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto text-micro text-ink-muted">Лише про комунікацію: клінічні дані — у ClinicCards. {text.length > NOTE_MAX - 100 && `${text.length} / ${NOTE_MAX}`}</span>
          <button type="submit" className="btn-primary btn-xs" disabled={!text.trim()}>Додати нотатку</button>
        </div>
      </form>
      {p.notes.length > 0 && (
        <ul className="grid gap-2">
          {p.notes.map((n) => (
            <li key={n.id} className="grid gap-1 rounded-thumb bg-surface-app px-3 py-2">
              <p className="whitespace-pre-wrap break-words text-row">{n.text}</p>
              <span className="flex items-center gap-2 text-micro text-ink-muted">
                <span>{[n.author, formatMoment(n.at, now)].filter(Boolean).join(' · ')}</span>
                <button type="button" className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-bold hover:bg-status-error-soft hover:text-status-error" onClick={() => setDoomed(n)}>
                  <Trash2 size={14} aria-hidden="true" />Видалити
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {doomed && (
        <Confirm title="Видалити нотатку?" action="Видалити" danger onClose={() => setDoomed(null)} onConfirm={() => onDelete(doomed.id)}>
          {doomed.mine ? 'Нотатку побачать усі в журналі, але в картці її більше не буде.' : `Це нотатка колеги (${doomed.author || 'автор невідомий'}). У картці її більше не буде.`}
        </Confirm>
      )}
    </Card>
  );
}

// ── Запити на прив'язку ────────────────────────────────────
function RequestsView({ api, snap, notify, now }) {
  const load = useCallback(() => api.linkRequests(), [api]);
  const [{ data, error, loading }, reload] = useLoad(load);
  const [confirm, setConfirm] = useState(null); // { req, candidate, relation } або { req, reject: true }
  const count = snap.linkRequests;
  useEffect(() => { reload(); }, [count, reload]); // колега опрацював запит або прийшов новий

  const act = async (fn, done) => {
    try {
      await fn();
      notify({ text: done });
    } catch (e) {
      notify({ text: `Не вдалося: ${e.message}` });
    }
    reload();
  };

  if (!data) return error ? <Failed error={error} onRetry={reload} title="Не вдалося завантажити запити" /> : <Skeleton rows={3} />;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto max-w-[60ch] text-small text-ink-soft">Людина поділилася в боті своїм номером. Оберіть її картку серед карток із цим номером — після підтвердження бот покаже їй візити й надсилатиме нагадування.</p>
        <button type="button" className="btn-ghost btn-xs" onClick={reload} disabled={loading}><RefreshCw size={16} aria-hidden="true" className={loading ? 'animate-spin' : ''} />Оновити</button>
      </div>
      {data.requests.length === 0 && <EmptyState icon={Link2} title="Відкритих запитів немає">Нові з&apos;являться тут, щойно хтось поділиться номером у боті.</EmptyState>}
      {data.requests.map((req) => {
        const anyLinked = req.candidates.some((c) => c.linked);
        return (
          <section key={req.id} className="grid gap-3 rounded-card border border-ink-line bg-surface-panel p-4 max-md:p-3">
            <div className="flex flex-wrap items-start gap-2">
              <div className="mr-auto min-w-0">
                <h3 className="text-body-strong">{req.name}{req.username && <span className="ml-1.5 font-medium text-ink-muted">{req.username}</span>}</h3>
                <p className="text-small text-ink-soft"><span className="tabular-nums">{req.phone}</span> · підтверджено в Telegram · {formatMoment(req.createdAt, now)}</p>
              </div>
              {req.dialogId && <a className="btn-secondary btn-xs" href={`#/dialogs/${req.dialogId}`}><MessageCircle size={16} aria-hidden="true" />Розмова</a>}
            </div>
            <p className="flex gap-1.5 rounded-thumb bg-status-attention-soft px-3 py-2 text-small text-status-attention-ink"><AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />{requestHint(req)}</p>
            {req.candidates.length > 0 && (
              <ul className="grid gap-2 sm:grid-cols-2">
                {req.candidates.map((c) => (
                  <li key={c.id} className={`grid content-start gap-1.5 rounded-thumb border px-3 py-2.5 ${c.linked ? 'border-status-success bg-status-success-soft' : 'border-ink-line'}`}>
                    <span className="flex flex-wrap items-center gap-2">
                      <a href={`#/patients/${encodeURIComponent(c.id)}`} className="text-row-strong hover:text-pink-800 hover:underline">{c.name}</a>
                      {c.linked && <span className="status status-success"><Check aria-hidden="true" />Підключено</span>}
                    </span>
                    <dl className="kv text-small">
                      <dt>Картка</dt><dd className="tabular-nums">{c.code || '—'}</dd>
                      <dt>Народження</dt><dd className="tabular-nums">{formatBirthday(c.birthday) || '—'}</dd>
                      <dt>Телефон</dt><dd className="tabular-nums">{c.phones.join(', ') || '—'}</dd>
                    </dl>
                    {c.missing && <span className="text-micro text-status-attention">картки вже немає в ClinicCards</span>}
                    {!c.linked && (
                      <span className="flex flex-wrap gap-1.5">
                        <button type="button" className="btn-primary btn-xs" onClick={() => setConfirm({ req, candidate: c, relation: 'self' })}>Це сам(а)</button>
                        <button type="button" className="btn-secondary btn-xs" onClick={() => setConfirm({ req, candidate: c, relation: 'guardian' })}>Пише опікун</button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-ink-line pt-3">
              <button type="button" className={`${anyLinked ? 'btn-primary' : 'btn-secondary'} btn-xs`} onClick={() => act(() => api.closeRequest(req.id, 'done'), 'Запит закрито')}>
                <Check size={16} aria-hidden="true" />Готово
              </button>
              {!anyLinked && (
                <button type="button" className="btn-danger btn-xs" onClick={() => setConfirm({ req, reject: true })}><X size={16} aria-hidden="true" />Не знайдено</button>
              )}
              <span className="text-micro text-ink-muted">{anyLinked ? '«Готово» закриває запит без повідомлення людині.' : '«Готово» закриває запит мовчки, «Не знайдено» — з повідомленням людині.'}</span>
            </div>
          </section>
        );
      })}

      {confirm?.reject && (
        <Confirm title="Картку не знайдено?" action="Не знайдено" danger onClose={() => setConfirm(null)}
          onConfirm={() => act(() => api.closeRequest(confirm.req.id, 'rejected'), 'Запит закрито, людина отримала повідомлення')}>
          {confirm.req.name} отримає повідомлення: автоматично знайти картку за номером не вдалося, адміністратор зв&apos;яжеться або можна написати у «Відділ турботи».
        </Confirm>
      )}
      {confirm?.candidate && (
        <Confirm title="Підключити картку?" action="Підключити" onClose={() => setConfirm(null)}
          onConfirm={() => act(async () => {
            const { done } = await api.linkPatient(confirm.req.id, confirm.candidate.id, confirm.relation);
            return done;
          }, `Картку «${confirm.candidate.name}» підключено, людина отримала повідомлення`)}>
          Telegram «{confirm.req.name}» отримає доступ до картки <b>{confirm.candidate.name}</b>{confirm.candidate.birthday && ` (${formatBirthday(confirm.candidate.birthday)})`}: візити й нагадування.
          {' '}{confirm.relation === 'self' ? 'Пише сам пацієнт.' : 'Пише опікун: батьки чи інший близький, що веде запис.'}
        </Confirm>
      )}
    </>
  );
}

function Skeleton({ rows }) {
  return (
    <div className="grid gap-3" aria-busy="true" aria-label="Завантажуємо">
      <div className="h-control w-2/3 animate-pulse rounded-full bg-surface-skeleton" />
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-12 animate-pulse rounded-thumb bg-surface-skeleton" />)}
    </div>
  );
}
