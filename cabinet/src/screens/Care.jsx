import { useCallback } from 'react';
import { inTelegram } from '../auth/telegram.js';
import { Empty, Failed, Questions, Write } from '../components/Common.jsx';
import { Icon, Skeleton } from '../components/ui.jsx';
import { useCab } from '../lib/cab.js';
import { useLive } from '../lib/hooks.js';
import { basisText, changeText, costOf, laterText, money, noSum, noSumAhead, priceNote, progress, stageOf, stateText, workNote } from '../lib/plan.js';
import { date } from '../lib/time.js';
import { PlanPrint } from './PlanPrint.jsx';

const STATE_ICON = { done: 'check', now: 'circle-dot', next: 'circle-dashed' };

function Mini({ stages, at }) {
  return (
    <ol className="stage-mini" data-many={stages.length > 6} aria-label={`Етап ${at + 1} з ${stages.length}`}>
      {stages.map((s, i) => (
        <li key={i} data-stage={s.state}>
          <span className="stage-mark" aria-hidden="true">{s.state === 'done' ? <Icon name="check" className="" /> : i + 1}</span>
          <span className="sr-only">Етап {i + 1}: {stateText(s).toLowerCase()}</span>
        </li>
      ))}
    </ol>
  );
}

function Estimate({ plan }) {
  const { label, sum, rows, note } = costOf(plan);
  return (
    <section className="cost cost-estimate">
      <h3 className="cost-label">{label}</h3>
      {sum === null ? <p className="text-base font-bold">{noSumAhead(plan)}</p> : <p className="cost-sum">{money(sum)}</p>}
      {note && <p className="cost-not"><Icon name="info" className="" />{note}</p>}
      {rows.length > 0 && <dl className="grid gap-1 border-t border-ink-line pt-3">{rows.map(([k, v]) => <div key={k} className="flex flex-wrap items-baseline justify-between gap-x-4"><dt>{k}</dt><dd className="sum">{money(v)}</dd></div>)}</dl>}
    </section>
  );
}

function Stage({ s, i, open }) {
  return (
    <li data-stage={s.state}>
      <span className="stage-mark" aria-hidden="true">{s.state === 'done' ? <Icon name="check" className="" /> : i + 1}</span>
      <details className="stage-card" open={open}>
        <summary>
          <span className="stage-name"><span className="stage-state"><Icon name={STATE_ICON[s.state]} className="h-3.5 w-3.5" />{stateText(s)}</span>{s.name}</span>
          {s.total === null ? <span className="ml-auto text-small font-bold text-ink-soft">{noSum(s)}</span> : <span className="sum">{money(s.total)}</span>}
          <Icon name="chevron-down" className="" />
        </summary>
        <div className="stage-body">
          {s.text && <p className="whitespace-pre-line">{s.text}</p>}
          {s.time && <p className="stage-fact"><Icon name="clock" className="" />{s.time}</p>}
          {s.total === null && laterText(s) && <p className="stage-fact"><Icon name="info" className="" />{laterText(s)}</p>}
          {s.works.length > 0 && (
            <ul className="work-list">
              {s.works.map((w, n) => (
                <li key={n}>
                  <span>{w.name}{w.tooth && <span className="tooth-tag">зуб {w.tooth}</span>}{workNote(w) && <small>{workNote(w)}</small>}</span>
                  {w.total !== null && <span className="sum">{w.discount > 0 && <del className="mr-2 font-normal text-ink-soft">{money(w.price * w.qty)}</del>}{money(w.total)}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </li>
  );
}

function Plan({ plan, first }) {
  const { stages } = plan;
  const p = progress(stages);
  const basis = basisText(plan);
  const meta = [basis && `Складено після ${basis}`, `Версія ${plan.version} від ${date(plan.at)}`, `Погоджено лікарем: ${plan.approvedBy}, ${date(plan.approvedAt)}`, plan.curator && `Куратор: ${plan.curator}`];
  const Title = first ? 'h1' : 'h2';
  return (
    <article className="cab-stack">
      <div className="grid justify-items-start gap-1.5">
        {p.finished ? <span className="status status-done"><Icon name="check" className="" />Завершено</span>
          : plan.changes.length > 0 && <span className="status status-new"><Icon name="refresh-cw" className="" />Оновлено</span>}
        <Title className="cab-title">{plan.title}</Title>
        <p className="visit-meta">{meta.filter(Boolean).join(' · ')}</p>
      </div>
      <div className="cab-cols">
        <div className="cab-stack">
          <section className="cab-card">
            <div className="grid gap-0.5">
              <p className="cost-label">{p.finished ? 'Усі етапи виконано' : `${p.going ? 'Зараз' : 'Наступний'} · ${stageOf(stages, p.at)}`}</p>
              {!p.finished && <h2 className="text-h3 font-extrabold">{stages[p.at].name}</h2>}
            </div>
            <Mini stages={stages} at={p.at} />
            {p.next && <p><b>Далі:</b> {p.next.name}{p.next.optional && ' (за потреби)'}</p>}
          </section>
          <div className="cab-only-m"><Estimate plan={plan} /></div>
          {plan.changes.length > 0 && (
            <div className="cab-note cab-note-info">
              <Icon name="info" />
              <div className="grid min-w-0 gap-1">
                <b>Що змінилося у версії {plan.version}</b>
                <ul className="change-list mt-1">{plan.changes.map((c, i) => <li key={i}><Icon name="chevron-right" className="" /><span>{changeText(c)}</span></li>)}</ul>
              </div>
            </div>
          )}
          <section className="cab-block">
            <h2 className="cab-h2">Етапи</h2>
            <ol className="stage-path">{stages.map((s, i) => <Stage key={i} s={s} i={i} open={!p.finished && i === p.at} />)}</ol>
          </section>
        </div>
        <div className="cab-stack">
          <div className="cab-only-w"><Estimate plan={plan} /></div>
          <p className="text-sm text-ink-soft">{priceNote(plan)}</p>
        </div>
      </div>
    </article>
  );
}

function Locked() {
  const { card } = useCab();
  return (
    <main className="cab-main">
      <h1 className="cab-title">Лікування</h1>
      <section className="cab-card">
        <h2 className="flex items-center gap-2 text-h3"><Icon name="lock" />Тут буде {card.child ? 'план лікування' : 'ваш план лікування'}</h2>
        <p className="max-w-read">Щоб його не побачив хтось інший, ми відкриваємо цей розділ після перевірки особи. Візьміть документ на найближчий візит і скажіть адміністратору, що хочете відкрити доступ.</p>
        <Write />
      </section>
    </main>
  );
}

export function Care() {
  const { card } = useCab();
  return card.care === 'open' ? <Plans key={card.id} card={card} /> : <Locked />;
}

function Plans({ card }) {
  const { api, data } = useCab();
  const live = useLive(useCallback(() => api.plans(card.id), [api, card.id]), 60_000);
  const plans = live.data?.plans;
  if (!plans?.length) {
    return (
      <main className="cab-main">
        <h1 className="cab-title">Лікування</h1>
        {live.error ? <Failed title="Не вдалося показати план" onRetry={live.reload} /> : !plans ? <Skeleton /> : (
          <Empty title="Плану ще немає" action={<Write className="btn-secondary" />}>Коли лікар погодить план, він з&apos;явиться тут, а ми напишемо вам у Telegram.</Empty>
        )}
      </main>
    );
  }
  return (
    <>
      <main className="cab-main print:hidden">
        {plans.map((p, i) => <Plan key={p.id} plan={p} first={i === 0} />)}
        <section className="cab-card">
          <h2 className="text-h3">Зберегти або надрукувати</h2>
          {inTelegram()
            ? <p>У Telegram зберегти файл не вийде. Надішліть боту команду /cabinet і відкрийте посилання в браузері.</p>
            : <><p>У вікні друку оберіть принтер або «Зберегти як PDF».</p><button type="button" className="btn-secondary btn-sm justify-self-start" onClick={() => window.print()}><Icon name="download" />Зберегти PDF</button></>}
        </section>
        <Questions title="Є запитання про план?" />
      </main>
      <div className="hidden print:block">{plans.map((p) => <PlanPrint key={p.id} plan={p} card={card} clinic={data.clinic} />)}</div>
    </>
  );
}
