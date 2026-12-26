import { AlertTriangle, Check, ChevronRight, Database, Plus, RefreshCw } from 'lucide-react';
import { IconButton } from '../components/ui.jsx';
import { money, setStageState, workTotal } from '../lib/plan.js';
import { addStage, dayText, diffText, doneLeft, doneStage, dropWork, fits, idsOf, keepOurs, skip, skippedLeft, takeChange, unlink, worksCount } from '../lib/planSource.js';
import { formatTime } from '../lib/time.js';

const Btn = ({ children, primary, ...props }) => <button type="button" className={`${primary ? 'btn-primary' : 'btn-secondary'} btn-xs`} {...props}>{children}</button>;

function Works({ list }) {
  return (
    <ul className="grid gap-0.5 text-micro text-ink-soft">
      {list.map((w) => (
        <li key={w.ids[0]} className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 [overflow-wrap:anywhere]">{w.name}{w.tooth && ` · зуб ${w.tooth}`}{w.qty > 1 && ` · ${w.qty} ×`}{w.discount > 0 && ` · знижка ${w.discount}%`}</span>
          <span className="num shrink-0">{money(workTotal(w))}</span>
        </li>
      ))}
    </ul>
  );
}

function More({ title, children }) {
  return (
    <details className="group border-t border-ink-line pt-2">
      <summary className="flex min-h-control cursor-pointer items-center gap-1.5 text-small font-bold [&::-webkit-details-marker]:hidden"><ChevronRight size={16} aria-hidden="true" className="shrink-0 group-open:rotate-90" />{title}</summary>
      <ul className="grid max-h-80 gap-2 overflow-y-auto pt-1">{children}</ul>
    </details>
  );
}

// Що робити з кожною різницею. Усе міняє лише нашу чернетку
function Diff({ d, form, body, edit }) {
  const row = {
    changed: () => (
      <>
        <Btn primary onClick={() => edit(takeChange(form, body, d))}>Оновити в плані</Btn>
        {d.now.length === 1 && <Btn onClick={() => edit(keepOurs(form, d))}>Лишити як є</Btn>}
      </>
    ),
    gone: () => (
      <>
        <Btn primary onClick={() => edit(dropWork(form, d.i, d.j))}>Прибрати з плану</Btn>
        <Btn onClick={() => edit(unlink(form, d.i, d.j))}>Лишити як є</Btn>
      </>
    ),
    done: () => <Btn primary onClick={() => edit({ ...form, stages: setStageState(form.stages, d.i, 'done') })}><Check size={16} aria-hidden="true" />Позначити виконаним</Btn>,
    added: () => (
      <>
        <Btn primary disabled={!fits(form, d.stage)} onClick={() => edit(addStage(form, d.stage))}><Plus size={16} aria-hidden="true" />Додати в план</Btn>
        <Btn onClick={() => edit(skip(form, idsOf(d.stage.works)))}>Не додавати</Btn>
        {!fits(form, d.stage) && <span className="text-micro text-ink-soft">У плані вже забагато етапів або робіт</span>}
      </>
    ),
  };
  return (
    <li className="grid gap-1.5 rounded-thumb bg-surface-app p-2.5">
      <p className="text-small font-bold [overflow-wrap:anywhere]">{diffText(d)}</p>
      {d.kind === 'added' && <Works list={d.stage.works} />}
      <div className="flex flex-wrap items-center gap-2">{row[d.kind]()}</div>
    </li>
  );
}

// source: { data } | { error } | null, поки читаємо. diffs — compare() з lib/planSource.js
export function PlanSource({ source, diffs, form, body, edit, onReload }) {
  const data = source?.data;
  const added = diffs.filter((d) => d.kind === 'added');
  const done = data ? doneLeft(body, data) : [];
  const skipped = data ? skippedLeft(body, data) : [];
  const linked = body.stages.some((s) => s.works.some((w) => w.cc));
  const state = !source ? 'Читаємо план. Це займе кілька секунд.'
    : source.error ? null
      : diffs.length ? 'Є відмінності. Вирішіть, що з них потрапить у план для пацієнта.'
        : linked ? 'Усе нове з ClinicCards у плані враховано.' : 'Запланованих робіт у ClinicCards немає.';
  return (
    <section className="grid gap-2 rounded-card border border-ink-line bg-surface-panel p-4 max-md:p-3" aria-busy={!source}>
      <div className="flex items-start gap-2">
        <Database size={18} aria-hidden="true" className="mt-1 shrink-0" />
        <div className="mr-auto min-w-0">
          <h3 className="text-body-strong">План у ClinicCards</h3>
          {state && <p className="text-small text-ink-soft" role="status">{state}{data && ` Звірено о ${formatTime(data.at)}.`}</p>}
        </div>
        {data && <IconButton icon={RefreshCw} label="Звірити з ClinicCards ще раз" className="btn-ghost" onClick={onReload} />}
      </div>
      {source?.error && (
        <div className="flex flex-wrap items-center gap-2 rounded-thumb bg-status-attention-soft px-3 py-2 text-small text-status-attention-ink" role="alert">
          <AlertTriangle size={16} aria-hidden="true" /><span className="mr-auto">Не вдалося звірити план: {source.error.message}. Правити його можна й далі.</span>
          <Btn onClick={onReload}>Спробувати ще раз</Btn>
        </div>
      )}
      {diffs.length > 0 && (
        <ul className="grid gap-2" aria-label="Відмінності від ClinicCards">
          {diffs.map((d) => <Diff key={`${d.kind}${d.i ?? d.stage.id}.${d.j ?? ''}`} d={d} form={form} body={body} edit={edit} />)}
        </ul>
      )}
      {added.length > 2 && <Btn onClick={() => edit(skip(form, added.flatMap((d) => idsOf(d.stage.works))))}>Не додавати жодного з {added.length} етапів</Btn>}
      {done.length > 0 && (
        <More title={`Виконане, якого немає в плані: ${worksCount(done.reduce((n, d) => n + d.works.length, 0))}`}>
          {done.map((d) => (
            <li key={d.day} className="grid gap-1.5 rounded-thumb bg-surface-app p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-auto text-small font-bold">{dayText(d.day)}</span>
                <Btn disabled={!fits(form, doneStage(d))} onClick={() => edit(addStage(form, doneStage(d), 'done'))}>Додати етапом</Btn>
              </div>
              <Works list={d.works} />
            </li>
          ))}
        </More>
      )}
      {skipped.length > 0 && (
        <More title={`Вирішили не показувати: ${worksCount(skipped.reduce((n, s) => n + s.works.length, 0))}`}>
          {skipped.map((s) => (
            <li key={s.id} className="grid gap-1.5 rounded-thumb bg-surface-app p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-auto min-w-0 text-small font-bold [overflow-wrap:anywhere]">{s.name}</span>
                <Btn disabled={!fits(form, s)} onClick={() => edit(addStage(form, s))}>Додати в план</Btn>
              </div>
              <Works list={s.works} />
            </li>
          ))}
        </More>
      )}
      <p className="text-micro text-ink-muted">Правте план тут як потрібно: у ClinicCards нічого не змінюється.</p>
    </section>
  );
}
