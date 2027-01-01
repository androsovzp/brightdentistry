import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown, ChevronRight, Eye, EyeOff, FileText, Hourglass, Pencil, Plus, RefreshCw, Send, Stethoscope, Trash2, X,
} from 'lucide-react';
import { ActionMenu, EmptyState, IconButton, Confirm, Modal } from '../components/ui.jsx';
import {
  BASES, capProblem, changeText, COSTS, emptyForm, errorsOf, LATER, laterText, LIMITS, maybe, money, move, newStage, newWork, notIncluded, PER_VISIT, PLAN_STATUS, planTotal, same, setStageState, STAGE_STATE, STAGE_STATES,
  stageTotal, toBody, toForm, versionText, visible, warningsOf, workTotal,
} from '../lib/plan.js';
import { autoPlan, compare, dayText, doneDay, dropStage, dropWork, formFrom, notActed, ownChanges, resetWork } from '../lib/planSource.js';
import { formatMoment } from '../lib/time.js';
import { PlanSource } from './PlanSource.jsx';

const ICON = { draft: Pencil, waiting: Hourglass, approved: Stethoscope, published: Eye, changed: AlertTriangle, hidden: EyeOff };

// Незбережене переживає перехід в інший розділ, але не закриття вкладки: медичні дані в браузері не лишаємо
const drafts = new Map();

export function PlanBadge({ status }) {
  const Icon = ICON[status];
  return <span className={`status ${PLAN_STATUS[status].tone} shrink-0`}><Icon aria-hidden="true" />{PLAN_STATUS[status].label}</span>;
}

// Блок у картці пацієнта: усі плани й кнопка нового
export function PlansCard({ p, now, Card }) {
  const base = `#/patients/${encodeURIComponent(p.id)}/plan`;
  return (
    <Card title="Плани лікування" aside={!p.missing && <a className="btn-secondary btn-xs" href={`${base}/new`}><Plus size={16} aria-hidden="true" />Новий план</a>}>
      {p.plans.length > 0 ? (
        <ul className="grid gap-1.5">
          {p.plans.map((plan) => (
            <li key={plan.id}>
              <a href={`${base}/${plan.id}`} className="grid gap-0.5 rounded-thumb border border-ink-line px-3 py-2 hover:bg-surface-hover">
                <span className="flex flex-wrap items-center gap-2"><span className="mr-auto min-w-0 text-row-strong [overflow-wrap:anywhere]">{plan.title}</span><PlanBadge status={plan.status} /></span>
                <span className="text-micro text-ink-muted">{versionText(plan, now)}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : <p className="text-small text-ink-muted">Планів ще немає.</p>}
      <p className="text-micro text-ink-muted">Пацієнт бачить план у кабінеті після погодження лікаря й публікації, якщо йому відкрито лікування.</p>
    </Card>
  );
}

export function PlanEditor({ api, p, planId, snap, navigate, notify, now, onChanged }) {
  const slot = `${snap.meId}:${p.id}:${planId}`;
  const me = snap.staff.find((s) => s.id === snap.meId)?.name || '';
  const [plan, setPlan] = useState(null); // остання відповідь сервера; null — новий план або ще завантажуємо
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null); // 'restored' | 'edited'
  const [checked, setChecked] = useState(false); // помилки показуємо після спроби зберегти
  const [open, setOpen] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null); // 'approve' | 'publish' | 'hide' | 'drop' | 'preview'
  const root = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState(null); // план у ClinicCards: { data } | { error }; null — читаємо
  const [reading, setReading] = useState(0);

  useEffect(() => {
    if (plan && String(plan.id) === planId) return undefined; // щойно створили: усе вже на екрані
    let gone = false;
    const show = (data) => {
      const draft = drafts.get(slot);
      const next = draft?.form || (data ? toForm(data.body) : emptyForm(me));
      setPlan(data);
      setForm(next);
      setNotice(!draft ? null : data && draft.rev !== data.rev ? 'edited' : 'restored');
      setOpen(new Set(next.stages.filter((s) => s.state === 'now' || !s.name).map((s) => s.key)));
      setError(null);
    };
    setForm(null);
    setChecked(false);
    if (planId === 'new') show(null);
    else api.plan(p.id, planId).then((data) => { if (!gone) show(data); }, (e) => { if (!gone) setError(e); });
    return () => { gone = true; };
  }, [slot, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const body = useMemo(() => form && toBody(form), [form]);
  const saved = useMemo(() => (plan ? toBody(toForm(plan.body)) : toBody(emptyForm(me))), [plan, me]);
  const dirty = Boolean(body) && !same(body, saved);
  const rewritten = dirty && !same(visible(body), visible(saved)); // змінилося те, що читає пацієнт
  const diffs = useMemo(() => (body && source?.data ? compare(body, source.data) : []), [body, source]);

  // Джерело істини — ClinicCards: звіряємо щоразу, коли відкрили план
  useEffect(() => {
    let gone = false;
    setSource(null);
    api.planSource(p.id).then((data) => { if (!gone) setSource({ data }); }, (e) => { if (!gone) setSource({ error: e }); });
    return () => { gone = true; };
  }, [api, p.id, reading]);

  // Новий план починаємо з того, що вже є в ClinicCards, якщо людина ще нічого не вписала
  useEffect(() => {
    const auto = source?.data && autoPlan(source.data);
    if (!auto || planId !== 'new' || plan || !form || dirty) return;
    const next = formFrom(auto, me);
    setForm(next);
    drafts.set(slot, { form: next, rev: null });
    setNotice('filled');
  }, [source, planId, plan, Boolean(form)]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const back = <a className="btn-ghost btn-xs justify-self-start" href={`#/patients/${encodeURIComponent(p.id)}`}><ArrowLeft size={16} aria-hidden="true" />До картки</a>;
  if (error) {
    return (
      <>
        {back}
        <EmptyState icon={AlertTriangle} title={error.detail === 'plan' ? 'План не знайдено' : 'Не вдалося відкрити план'}
          action={<button type="button" className="btn-secondary btn-xs" onClick={() => { setError(null); setAttempt(attempt + 1); }}><RefreshCw size={16} aria-hidden="true" />Спробувати ще раз</button>}>
          {error.message}
        </EmptyState>
      </>
    );
  }
  if (!form) return <>{back}<div className="h-40 animate-pulse rounded-card bg-surface-skeleton" aria-busy="true" aria-label="Завантажуємо" /></>;

  const edit = (next) => {
    setForm(next);
    if (same(toBody(next), saved)) drafts.delete(slot);
    else drafts.set(slot, { form: next, rev: drafts.get(slot)?.rev ?? plan?.rev ?? null });
  };
  const setStage = (i, patch) => edit({ ...form, stages: form.stages.map((s, n) => (n === i ? { ...s, ...patch } : s)) });
  const setWork = (i, j, patch) => setStage(i, { works: form.stages[i].works.map((w, n) => (n === j ? { ...w, ...patch } : w)) });
  const toggle = (id) => setOpen((all) => { const next = new Set(all); if (!next.delete(id)) next.add(id); return next; });
  const addStage = () => {
    const stage = newStage();
    edit({ ...form, stages: [...form.stages, stage] });
    setOpen((all) => new Set(all).add(stage.key));
    setTimeout(() => document.getElementById(`stage-${stage.key}`)?.focus(), 0);
  };
  const removeStage = (i) => {
    const before = form;
    const { name } = form.stages[i];
    edit(dropStage(form, i));
    notify({ text: name ? `Етап «${name}» прибрано` : 'Етап прибрано', action: 'Повернути', onAction: () => edit(before) });
  };

  const problems = errorsOf(body);
  const shown = checked ? problems : {};
  const status = plan?.status || 'draft';
  const reset = () => {
    drafts.delete(slot);
    setForm(plan ? toForm(plan.body) : emptyForm(me));
    setNotice(null);
    setChecked(false);
  };
  // Дія на сервері: у відповіді — увесь план, тож екран одразу показує новий стан
  const run = async (fn, done) => {
    setBusy(true);
    try {
      const next = await fn();
      setPlan(next);
      onChanged();
      notify({ text: typeof done === 'function' ? done(next) : done });
      return next;
    } catch (e) {
      if (e.detail === 'edited') setNotice('edited');
      else notify({ text: `Не вдалося: ${e.message}` });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    setChecked(true);
    if (Object.keys(problems).length) {
      setOpen(new Set([...open, ...form.stages.filter((_, i) => Object.keys(problems).some((k) => k.startsWith(`${i}.`))).map((s) => s.key)]));
      setTimeout(() => root.current?.querySelector('[aria-invalid=true]')?.focus(), 0);
      return;
    }
    const sent = body;
    const next = await run(() => (plan ? api.savePlan(p.id, plan.id, plan.rev, sent) : api.createPlan(p.id, sent)), 'Чернетку збережено');
    if (!next) return;
    drafts.delete(slot);
    setNotice(null);
    setChecked(false);
    if (!plan) navigate(`patients/${encodeURIComponent(p.id)}/plan/${next.id}`, { replace: true });
  };
  const reload = () => { drafts.delete(slot); setPlan(null); setNotice(null); setAttempt(attempt + 1); };

  const warnings = [
    ...(diffs.length ? [`Відмінностей від ClinicCards, про які ще не вирішили: ${diffs.length}`] : []),
    ...(source?.error ? ['План не звірено з ClinicCards'] : []), ...warningsOf(body), ...(source?.data ? notActed(body, source.data) : []),
  ];
  const capped = capProblem(body, plan?.ceiling ?? null); // сервер із цим не погодить
  const preview = <Preview body={body} />;
  return (
    <div className="contents" ref={root}>
      {back}
      <div className="z-10 flex flex-wrap items-center gap-2 bg-surface-app md:sticky md:top-0 md:-my-2 md:py-2">
        <div className="mr-auto min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-h3 font-extrabold">{plan ? 'План лікування' : 'Новий план лікування'}<PlanBadge status={status} /></h2>
          <p className="text-small text-ink-soft">{[p.name, plan && versionText(plan, now), plan?.updatedBy].filter(Boolean).join(' · ')}</p>
        </div>
        <button type="button" className="btn-secondary btn-xs lg:hidden" onClick={() => setAsk('preview')}><Eye size={16} aria-hidden="true" />Очима пацієнта</button>
        {dirty || !plan ? (
          <>
            {dirty && <button type="button" className="btn-secondary btn-xs" disabled={busy} onClick={() => setAsk('drop')}>Скасувати зміни</button>}
            <button type="button" className="btn-primary btn-xs" disabled={busy || !dirty || notice === 'edited'} onClick={save}>Зберегти чернетку</button>
          </>
        ) : (
          <>
            {['draft', 'changed', 'hidden'].includes(status) && (
              <>
                <button type="button" className="btn-secondary btn-xs" disabled={busy || !body.stages.length || Boolean(capped)} onClick={() => setAsk('approve')}><Stethoscope size={16} aria-hidden="true" />Записати погодження</button>
                <button type="button" className="btn-primary btn-xs" disabled={busy || !body.stages.length || Boolean(capped)} onClick={() => run(() => api.submitPlan(p.id, plan.id, plan.rev), 'План чекає на погодження лікаря')}>Передати лікарю</button>
              </>
            )}
            {status === 'waiting' && <button type="button" className="btn-primary btn-xs" disabled={busy || Boolean(capped)} onClick={() => setAsk('approve')}><Stethoscope size={16} aria-hidden="true" />Записати погодження</button>}
            {status === 'approved' && <button type="button" className="btn-primary btn-xs" disabled={busy} onClick={() => setAsk('publish')}><Send size={16} aria-hidden="true" />Опублікувати</button>}
          </>
        )}
        {plan?.version && status !== 'hidden' && <ActionMenu items={[{ label: 'Прибрати з кабінету', icon: EyeOff, danger: true, onSelect: () => setAsk('hide') }]} />}
      </div>

      {notice === 'edited' && (
        <Note tone="error">
          <span>План щойно змінив хтось із колег. Ваші правки лишилися на екрані, але зберегти їх поверх чужих не можна: перепишіть потрібне й відкрийте нову версію.</span>
          <button type="button" className="btn-secondary btn-xs" onClick={reload}><RefreshCw size={16} aria-hidden="true" />Відкрити нову версію</button>
        </Note>
      )}
      {capped && <Note tone="error"><span>{capped}</span></Note>}
      {notice === 'restored' && dirty && <Note tone="info"><span>Тут ваші незбережені зміни. Збережіть чернетку, щоб їх побачили колеги.</span></Note>}
      {notice === 'filled' && dirty && <Note tone="info"><span>План заповнено з ClinicCards. Приберіть зайве, поясніть етапи простими словами й збережіть чернетку.</span></Note>}
      <p className="text-small text-ink-soft">
        {dirty && plan ? (status === 'approved' && rewritten ? 'Є незбережені зміни. Після збереження план доведеться погодити знову.' : 'Є незбережені зміни.') : PLAN_STATUS[status].hint}
        {!dirty && plan?.approved && ` Погодження: ${plan.approved.doctor}, ${formatMoment(plan.approved.at, now)}.`}
      </p>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid min-w-0 gap-3">
          <section className="grid gap-3 rounded-card border border-ink-line bg-surface-panel p-4 max-md:p-3">
            <Field label="Назва плану" value={form.title} max={LIMITS.title} error={shown.title} placeholder="Напр., «Вирівнювання зубів»" onChange={(title) => edit({ ...form, title })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Лікар" value={form.doctor} max={LIMITS.doctor} placeholder="Хто веде лікування" onChange={(doctor) => edit({ ...form, doctor })} />
              <Field label="Куратор" value={form.curator} max={LIMITS.curator} placeholder="До кого звертатися із запитаннями" onChange={(curator) => edit({ ...form, curator })} />
              <Select label="Складено після" value={form.basis} options={BASES} onChange={(basis) => edit({ ...form, basis })} />
              {form.basis && <Field label="Дата" type="date" value={form.basis_on} onChange={(basis_on) => edit({ ...form, basis_on })} />}
            </div>
            <Tick checked={form.cap} onChange={(cap) => edit({ ...form, cap })} label="Ціна не зросте (лікування в наркозі)">
              Пацієнт побачить «не більше ніж». Чого не знаєте напевно, рахуйте за найскладнішим варіантом: після публікації суму можна лише зменшити.
            </Tick>
          </section>

          <PlanSource source={source} diffs={diffs} form={form} body={body} edit={edit} onReload={() => setReading(reading + 1)} />

          <ol className="grid gap-3">
            {form.stages.map((s, i) => (
              <Stage
                key={s.key} stage={s} body={body.stages[i]} index={i} last={i === form.stages.length - 1} open={open.has(s.key)} errors={shown}
                onToggle={() => toggle(s.key)} onChange={(patch) => setStage(i, patch)} onWork={(j, patch) => setWork(i, j, patch)}
                onState={(state) => edit({ ...form, stages: setStageState(form.stages, i, state) })}
                onMove={(by) => edit({ ...form, stages: move(form.stages, i, by) })} onRemove={() => removeStage(i)}
                source={source?.data} onDropWork={(j) => edit(dropWork(form, i, j))} onReset={(j) => edit(resetWork(form, i, j))}
              />
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary btn-xs" disabled={form.stages.length >= LIMITS.stages} onClick={addStage}><Plus size={16} aria-hidden="true" />Додати етап</button>
            {dirty && <button type="button" className="btn-primary btn-xs ml-auto md:hidden" disabled={busy || notice === 'edited'} onClick={save}>Зберегти чернетку</button>}
          </div>
        </div>

        <aside className="grid gap-3 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto">
          {warnings.length > 0 && (
            <section className="grid gap-1 rounded-card border border-status-attention-line bg-status-attention-soft p-3 text-small text-status-attention-ink">
              <h3 className="flex items-center gap-1.5 font-extrabold"><AlertTriangle size={16} aria-hidden="true" />Перевірте перед публікацією</h3>
              <ul className="list-disc pl-6">{warnings.map((w, i) => <li key={`${i}${w}`} className="[overflow-wrap:anywhere]">{w}</li>)}</ul>
            </section>
          )}
          {!dirty && plan?.changes.length > 0 && <Changes list={plan.changes} />}
          <section className="grid gap-3 rounded-card border border-ink-line bg-surface-panel p-4 max-lg:hidden">
            <h3 className="flex items-center gap-1.5 text-body-strong"><Eye size={16} aria-hidden="true" />Очима пацієнта</h3>
            {preview}
          </section>
        </aside>
      </div>

      {ask === 'preview' && <Modal title="Очима пацієнта" onClose={() => setAsk(null)}><div className="max-h-[70dvh] overflow-y-auto">{preview}</div></Modal>}
      {ask === 'drop' && <Confirm title="Скасувати зміни?" action="Скасувати зміни" danger onClose={() => setAsk(null)} onConfirm={reset}>Усе, що ви змінили після останнього збереження, зникне.</Confirm>}
      {ask === 'hide' && (
        <Confirm title="Прибрати план із кабінету?" action="Прибрати" danger onClose={() => setAsk(null)} onConfirm={() => run(() => api.hidePlan(p.id, plan.id), 'План прибрано з кабінету')}>
          Пацієнт більше не бачитиме цього плану. Опубліковані версії збережуться. Щоб показати план знову, потрібні погодження лікаря й публікація.
        </Confirm>
      )}
      {ask === 'approve' && (
        <Approve doctor={body.doctor} onClose={() => setAsk(null)}
          onConfirm={(doctor) => run(() => api.approvePlan(p.id, plan.id, plan.rev, doctor), 'Погодження записано')} />
      )}
      {ask === 'publish' && (
        <Publish plan={plan} warnings={warnings} onClose={() => setAsk(null)}
          onConfirm={() => run(() => api.publishPlan(p.id, plan.id, plan.rev), (next) => (next.sent ? 'План опубліковано, сповіщення надіслано' : 'План опубліковано'))} />
      )}
    </div>
  );
}

function Note({ tone, children }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 rounded-thumb px-3 py-2 text-small font-bold ${tone === 'error' ? 'bg-status-error-soft text-status-error-ink' : 'bg-status-new-soft text-status-new-ink'}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

function Select({ label, value, options, onChange }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label className="field-label !mb-1 !text-small" htmlFor={id}>{label}</label>
      <select id={id} className="select-btn w-full" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </div>
  );
}

function Tick({ label, checked, onChange, children }) {
  return (
    <label className="flex min-h-control cursor-pointer items-start gap-2 py-1.5 text-small">
      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-pink-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><b>{label}</b>{children && <span className="block text-ink-soft">{children}</span>}</span>
    </label>
  );
}

function Field({ label, value, onChange, max, error, placeholder, className = '', inputMode, id, rows, type }) {
  const own = useId();
  const fieldId = id || own;
  const props = {
    id: fieldId, type, value, maxLength: max, placeholder, inputMode, autoComplete: 'off', 'aria-invalid': Boolean(error), 'aria-describedby': error ? `${fieldId}-e` : undefined,
    onChange: (e) => onChange(e.target.value),
  };
  return (
    <div className={`min-w-0 ${className}`}>
      <label className="field-label !mb-1 !text-small" htmlFor={fieldId}>{label}</label>
      {rows ? <textarea {...props} rows={rows} className="field !h-auto min-h-20 w-full resize-y !px-2.5 !py-2 md:text-sm" /> : <input {...props} className="field !h-control w-full !px-2.5 md:text-sm" />}
      {error && <p className="field-error" id={`${fieldId}-e`}>{error}</p>}
    </div>
  );
}

function Stage({ stage: s, body, index: i, last, open, errors, onToggle, onChange, onWork, onState, onMove, onRemove, source, onDropWork, onReset }) {
  const id = useId();
  const total = stageTotal(body);
  const n = i + 1;
  const priced = s.cost === 'shown';
  const broken = Object.keys(errors).some((k) => k.startsWith(`${i}.`));
  return (
    <li className={`grid gap-3 rounded-card border bg-surface-panel p-3 ${broken ? 'border-status-error' : open ? 'border-pink-600' : 'border-ink-line'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="flex min-h-control min-w-[10rem] flex-1 items-center gap-2 rounded-field text-left" aria-expanded={open} aria-controls={id} onClick={onToggle}>
          {open ? <ChevronDown size={18} aria-hidden="true" className="shrink-0" /> : <ChevronRight size={18} aria-hidden="true" className="shrink-0" />}
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface-app text-micro font-extrabold"><span className="sr-only">Етап </span>{n}</span>
          <span className="min-w-0 text-row-strong [overflow-wrap:anywhere]">{s.name || 'Без назви'}<span className="block text-micro font-medium text-ink-muted">{maybe(s) ? 'За потреби' : STAGE_STATE[s.state]}</span></span>
        </button>
        <span className={total === null ? 'text-small font-bold text-ink-soft' : 'num font-extrabold'}>{total !== null ? money(total) : s.cost === 'visits' ? 'За візит' : 'Без вартості'}</span>
        <span className="flex">
          <IconButton icon={ArrowUp} label={`Етап ${n}: вище`} className="btn-ghost disabled:bg-transparent" disabled={i === 0} onClick={() => onMove(-1)} />
          <IconButton icon={ArrowDown} label={`Етап ${n}: нижче`} className="btn-ghost disabled:bg-transparent" disabled={last} onClick={() => onMove(1)} />
          <IconButton icon={Trash2} label={`Етап ${n}: прибрати`} className="btn-ghost" onClick={onRemove} />
        </span>
      </div>
      {open && (
        <div id={id} className="grid gap-3">
          <Field id={`stage-${s.key}`} label="Назва етапу" value={s.name} max={LIMITS.name} error={errors[`${i}.name`]} placeholder="Напр., «Обстеження»" onChange={(name) => onChange({ name })} />
          <Field label="Пояснення для пацієнта" value={s.text} max={LIMITS.text} rows={3} placeholder="Що робитимуть і навіщо, 1–3 прості речення" onChange={(text) => onChange({ text })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Орієнтовний час" value={s.time} max={LIMITS.time} placeholder="Лише якщо вказав лікар" onChange={(time) => onChange({ time })} />
            <Select label="Стан" value={s.state} options={STAGE_STATES} onChange={onState} />
            <Select label="Вартість для пацієнта" value={s.cost} options={COSTS} onChange={(cost) => onChange({ cost })} />
            {s.state === 'next' && <Tick checked={s.optional} onChange={(optional) => onChange({ optional })} label="За потреби">Чи потрібен етап, вирішать під час лікування</Tick>}
          </div>
          {(!priced || !s.works.length) && (
            <Field label={s.cost === 'visits' ? 'Пояснення про оплату' : 'Чому вартості ще немає'} value={s.later} max={LIMITS.later} placeholder={s.cost === 'visits' ? PER_VISIT : LATER} onChange={(later) => onChange({ later })} />
          )}
          {s.works.length > 0 && (
            <ul className="grid gap-2" aria-label={`Роботи етапу ${n}`}>
              {s.works.map((w, j) => {
                const at = `${i}.${j}`;
                const sum = workTotal(body.works[j]);
                return (
                  <li key={w.key} className="grid grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,5fr)_minmax(0,4fr)] items-start gap-2 rounded-thumb bg-surface-app p-2.5 xl:grid-cols-[minmax(0,1fr)_4.5rem_4rem_6.5rem_4.5rem]">
                    <Field label="Робота" value={w.name} max={LIMITS.work} error={errors[`${at}.name`]} className="max-xl:col-span-4" onChange={(name) => onWork(j, { name })} />
                    <Field label="Зуб" value={w.tooth} max={LIMITS.tooth} onChange={(tooth) => onWork(j, { tooth })} />
                    <Field label="Кільк." value={w.qty} max={2} inputMode="numeric" error={errors[`${at}.qty`]} onChange={(qty) => onWork(j, { qty })} />
                    {priced && <Field label="Ціна, грн" value={w.price} max={12} inputMode="decimal" error={errors[`${at}.price`]} onChange={(price) => onWork(j, { price })} />}
                    {priced && <Field label="Знижка, %" value={w.discount} max={3} inputMode="numeric" error={errors[`${at}.discount`]} onChange={(discount) => onWork(j, { discount })} />}
                    <Origin work={body.works[j]} source={source} onReset={() => onReset(j)} />
                    <div className="col-span-full flex items-center justify-between gap-2 text-small">
                      <span className="num font-extrabold">{!priced ? '' : sum === null ? '—' : money(sum)}</span>
                      <button type="button" className="inline-flex min-h-control items-center gap-1 rounded-md px-1.5 font-bold text-ink-soft hover:text-status-error" onClick={() => onDropWork(j)}>
                        <X size={14} aria-hidden="true" />Прибрати<span className="sr-only"> роботу {w.name || j + 1}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <button type="button" className="btn-secondary btn-xs justify-self-start" disabled={s.works.length >= LIMITS.works} onClick={() => onChange({ works: [...s.works, newWork()] })}><Plus size={16} aria-hidden="true" />Додати роботу</button>
        </div>
      )}
    </li>
  );
}

// Звідки робота і чим відрізняється від ClinicCards
function Origin({ work, source, onReset }) {
  const own = ownChanges(work);
  const day = doneDay(work, source);
  return (
    <div className="col-span-full flex flex-wrap items-center gap-x-2 text-micro text-ink-muted">
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {!work.cc ? 'Лише в нашому плані' : own.length ? <>У ClinicCards: <b className="text-ink-soft">{own.map(([, text]) => text).join(', ')}</b></> : 'Як у ClinicCards'}
        {day && ` · виконано ${dayText(day)}`}
      </span>
      {own.length > 0 && <button type="button" className="inline-flex min-h-control items-center rounded-md px-1.5 font-bold text-pink-700 underline" onClick={onReset}>Повернути<span className="sr-only"> значення з ClinicCards: {work.cc.name}</span></button>}
    </div>
  );
}

function Changes({ list }) {
  return (
    <section className="grid gap-1 rounded-card border border-ink-line bg-surface-panel p-3 text-small">
      <h3 className="font-extrabold">Що змінилося проти опублікованої версії</h3>
      <ul className="list-disc pl-5 text-ink-soft">{list.map((c, i) => <li key={i} className="[overflow-wrap:anywhere]">{changeText(c)}</li>)}</ul>
    </section>
  );
}

// Той самий зміст і порядок, що й на екрані «Лікування» в кабінеті, але у вигляді панелі
function Preview({ body }) {
  const { total, done, ahead, without } = planTotal(body);
  return (
    <div className="grid gap-3 text-row">
      <div>
        <p className="text-row-strong [overflow-wrap:anywhere]">{body.title || 'Назва плану'}</p>
        <p className="text-small text-ink-soft">{[body.doctor && `Лікар: ${body.doctor}`, body.curator && `Куратор: ${body.curator}`].filter(Boolean).join(' · ')}</p>
      </div>
      {total !== null && (
        <div className="grid gap-1 rounded-thumb bg-surface-app px-3 py-2">
          {(body.cap ? [['Уся вартість — не більше ніж', total]] : [['Вже виконано', done], ['Орієнтовно попереду', ahead]]).filter(([, v]) => v !== null).map(([k, v]) => (
            <p key={k}><span className="block text-micro text-ink-muted">{k}</span><span className="num text-h3 font-extrabold">{money(v)}</span></p>
          ))}
          {!body.cap && without.length > 0 && <p className="text-micro text-ink-soft">{notIncluded(without)}</p>}
        </div>
      )}
      {!body.stages.length && <p className="text-small text-ink-muted">Етапів ще немає.</p>}
      <ol className="grid gap-3">
        {body.stages.map((s, i) => {
          const sum = stageTotal(s);
          return (
            <li key={i} className="grid gap-1 border-t border-ink-line pt-2.5">
              <p className="flex items-baseline justify-between gap-2"><span className="min-w-0 text-row-strong [overflow-wrap:anywhere]">{i + 1}. {s.name || 'Без назви'}</span>{sum !== null && <span className="num font-extrabold">{money(sum)}</span>}</p>
              <p className="text-micro font-bold text-ink-muted">{[maybe(s) ? 'За потреби' : STAGE_STATE[s.state], s.time].filter(Boolean).join(' · ')}</p>
              {s.text && <p className="whitespace-pre-line text-small text-ink-soft [overflow-wrap:anywhere]">{s.text}</p>}
              {sum === null && <p className="text-small text-ink-soft">{laterText(s)}</p>}
              {s.works.length > 0 && (
                <ul className="grid gap-0.5 text-small">
                  {s.works.map((w, j) => (
                    <li key={j} className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 [overflow-wrap:anywhere]">{w.name || 'Без назви'}<span className="text-ink-muted">{[w.tooth && `зуб ${w.tooth}`, w.qty > 1 && (sum === null || w.price === null ? `${w.qty} ×` : `${w.qty} × ${money(w.price)}`), sum !== null && w.discount > 0 && `знижка ${w.discount}%`].filter(Boolean).map((x) => ` · ${x}`).join('')}</span></span>
                      {s.cost === 'shown' && <span className="num">{workTotal(w) === null ? '—' : money(workTotal(w))}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Approve({ doctor, onClose, onConfirm }) {
  const [name, setName] = useState(doctor);
  const ready = name.trim().length >= 3;
  return (
    <Modal title="Записати погодження лікаря" onClose={onClose}>
      <form className="contents" onSubmit={(e) => { e.preventDefault(); if (!ready) return; onClose(); onConfirm(name.trim()); }}>
        <p className="text-row text-ink-soft">Записуйте, лише коли лікар прочитав саме цей текст і погодив його. Ім&apos;я лікаря побачить пацієнт, а в журналі лишиться, хто зробив запис.</p>
        <Field label="Хто погодив" value={name} max={LIMITS.doctor} placeholder="Прізвище, ім'я, по батькові" onChange={setName} />
        <div className="confirm-actions">
          <button type="button" className="btn-secondary btn-xs" onClick={onClose}>Скасувати</button>
          <button type="submit" className="btn-primary btn-xs" disabled={!ready}><Check size={16} aria-hidden="true" />Записати</button>
        </div>
      </form>
    </Modal>
  );
}

function Publish({ plan, warnings, onClose, onConfirm }) {
  return (
    <Modal title={plan.version ? `Опублікувати версію ${plan.version + 1}?` : 'Опублікувати план?'} onClose={onClose}>
      <div className="grid max-h-[60dvh] gap-3 overflow-y-auto text-row text-ink-soft">
        {plan.readers.length > 0
          ? <p>План побачать у кабінеті: <b className="text-ink">{plan.readers.join(', ')}</b>. У Telegram прийде повідомлення, що план оновлено: без назви, сум і подробиць.</p>
          : <p className="flex gap-1.5 rounded-thumb bg-status-attention-soft px-3 py-2 text-status-attention-ink"><AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />Поки план ніхто не побачить: лікування нікому не відкрито. Це роблять у картці, у блоці «Кабінет пацієнта».</p>}
        <p className="flex items-center gap-1.5"><Stethoscope size={16} aria-hidden="true" className="shrink-0" />Погодження: {plan.approved?.doctor}</p>
        {plan.changes.length > 0 && <Changes list={plan.changes} />}
        {warnings.length > 0 && (
          <div className="rounded-thumb bg-status-attention-soft px-3 py-2 text-small text-status-attention-ink">
            <p className="font-extrabold">Перевірте ще раз</p>
            <ul className="list-disc pl-5">{warnings.map((w, i) => <li key={i} className="[overflow-wrap:anywhere]">{w}</li>)}</ul>
          </div>
        )}
      </div>
      <div className="confirm-actions">
        <button type="button" className="btn-secondary btn-xs" onClick={onClose}>Скасувати</button>
        <button type="button" className="btn-primary btn-xs" onClick={() => { onClose(); onConfirm(); }}><FileText size={16} aria-hidden="true" />Опублікувати</button>
      </div>
    </Modal>
  );
}
