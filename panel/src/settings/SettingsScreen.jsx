import { useCallback, useState } from 'react';
import { AlertTriangle, FlaskConical, Globe, RefreshCw, UserMinus } from 'lucide-react';
import { Confirm, EmptyState } from '../components/ui.jsx';
import { stamp } from '../lib/audit.js';
import { useLoad } from '../lib/hooks.js';
import { about, done, effect, isMailing, LABEL, question, TEST_MODE } from '../lib/settings.js';

// #/settings — ті самі перемикачі, що в боті («⚙️ Налаштування»), з поясненням, кому тепер писатиме бот
export function SettingsScreen({ api, notify, now }) {
  const [{ data, error }, reload] = useLoad(api.settings);
  const [asking, setAsking] = useState(null); // { key, on, title, text, action }
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(null);

  const change = useCallback(async (key, on, agreed) => {
    setBusy(key);
    try {
      await api.setFlag(key, on, agreed);
      notify({ text: done(key, on, data) });
    } catch (e) {
      notify({ text: `Не вдалося: ${e.message}` });
    }
    await reload();
    setBusy(null);
  }, [api, data, notify, reload]);
  const ask = (key, on) => {
    const q = question(key, on, data);
    if (q) setAsking({ key, on, ...q });
    else change(key, on, false);
  };
  const remove = async (t) => {
    try {
      await api.removeTester(t.ref);
      notify({ text: 'Прибрано з тесту' });
    } catch (e) {
      notify({ text: `Не вдалося: ${e.message}` });
    }
    reload();
  };

  let body;
  if (!data) {
    body = error ? (
      <EmptyState icon={AlertTriangle} title="Не вдалося завантажити налаштування" action={<button type="button" className="btn-secondary btn-xs" onClick={reload}><RefreshCw size={16} aria-hidden="true" />Спробувати ще раз</button>}>
        {error.message}
      </EmptyState>
    ) : <Skeleton />;
  } else {
    body = (
      <>
        {error && <p className="flex items-center gap-1.5 text-small font-bold text-status-error" role="alert"><AlertTriangle size={16} aria-hidden="true" />Не вдалося оновити: {error.message}. Нижче — попередні дані.</p>}
        <Mode data={data} now={now} busy={busy !== null} onChange={(on) => ask(TEST_MODE, on)} />
        <Group title="Повідомлення пацієнтам" flags={data.flags.filter((f) => isMailing(f.key))} {...{ data, now, busy, ask }} />
        <Group title="Картки, розклад і кабінет" flags={data.flags.filter((f) => !isMailing(f.key))} {...{ data, now, busy, ask }} />
        <Testers data={data} onRemove={setRemoving} />
        <p className="text-micro font-medium text-ink-muted">
          Зміни діють одразу, і в боті теж. Інші головні адміністратори отримують сповіщення в Telegram про кожен перемикач, а хто й що змінив, видно в «Журналі доступу».
          Працівники, черговий і група з гілками — поки що в боті, у «Налаштуваннях».
        </p>
      </>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-3xl gap-5 p-4 max-md:p-3">{body}</div>
      {asking && (
        <Confirm title={asking.title} action={asking.action} onClose={() => setAsking(null)} onConfirm={() => change(asking.key, asking.on, true)}>{asking.text}</Confirm>
      )}
      {removing && (
        <Confirm title="Прибрати з тесту?" action="Прибрати" onClose={() => setRemoving(null)} onConfirm={() => remove(removing)}>
          {nameOf(removing)}: у тестовому режимі бот більше не надсилатиме цій людині нагадувань і анкет.
        </Confirm>
      )}
    </div>
  );
}

const Changed = ({ item, now }) => (item.changedAt
  ? <p className="text-micro text-ink-muted">Змінено {stamp(item.changedAt, now)}{item.changedBy && ` · ${item.changedBy}`}</p>
  : null);

// Головне на екрані: кому бот узагалі пише з власної ініціативи
function Mode({ data, now, busy, onChange }) {
  const test = data.testMode.on;
  const Icon = test ? FlaskConical : Globe;
  return (
    <section className={`flex flex-wrap items-start gap-3 rounded-card border p-4 max-md:p-3 ${test ? 'border-status-new-line bg-status-new-soft' : 'border-ink-line bg-surface-panel'}`}>
      <Icon size={22} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div className="grid min-w-0 flex-1 basis-64 gap-1">
        <h2 className="text-body-strong">{test ? 'Тестовий режим' : 'Бот відкрито для всіх'}</h2>
        <p className="text-small text-ink-soft">
          {test
            ? 'Нагадування й анкети бот надсилає лише тестувальникам зі списку нижче. Відповіді в розмовах отримують усі.'
            : 'Нагадування й анкети бот надсилає всім пацієнтам, які підключили картку й дали згоду.'}
        </p>
        <Changed item={data.testMode} now={now} />
      </div>
      <button type="button" className="btn-secondary btn-xs" disabled={busy} onClick={() => onChange(!test)}>
        {test ? <><Globe size={16} aria-hidden="true" />Відкрити для всіх</> : <><FlaskConical size={16} aria-hidden="true" />Повернути тестовий режим</>}
      </button>
    </section>
  );
}

function Group({ title, flags, data, now, busy, ask }) {
  return (
    <section className="grid gap-2">
      <h2 className="text-body-strong">{title}</h2>
      <ul className="rounded-card border border-ink-line bg-surface-panel">
        {flags.map((f) => (
          <li key={f.key} className="flex items-start gap-3 border-b border-ink-line p-4 last:border-b-0 max-md:p-3">
            <div className="grid min-w-0 flex-1 gap-1">
              <h3 id={`flag-${f.key}`} className="text-row-strong">{LABEL[f.key]}</h3>
              <p className="text-small text-ink-soft">{about(f.key, data)}</p>
              <p id={`effect-${f.key}`} className={`text-small font-bold ${f.on ? 'text-status-success' : 'text-ink-soft'}`}>{effect(f.key, f.on, data)}</p>
              <Changed item={f} now={now} />
            </div>
            <button
              type="button" role="switch" className="switch shrink-0" aria-checked={f.on} aria-labelledby={`flag-${f.key}`} aria-describedby={`effect-${f.key}`}
              disabled={busy !== null} onClick={() => ask(f.key, !f.on)}
            >
              <i /><span aria-hidden="true" className="w-9 text-left text-small text-ink-soft max-md:hidden">{f.on ? 'Увімк.' : 'Вимк.'}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const nameOf = (t) => t.patients[0]?.name || t.name || 'Людина, яка ще не запускала бота';

function Testers({ data, onRemove }) {
  return (
    <section className="grid gap-2">
      <h2 className="text-body-strong">Тестувальники{data.testers.length > 0 && <span className="ml-1.5 text-ink-muted">{data.testers.length}</span>}</h2>
      <p className="text-small text-ink-soft">
        {data.testMode.on ? 'Зараз лише ці люди отримують нагадування й анкети.' : 'Бот відкрито для всіх, тож зараз список не діє. Він знадобиться, якщо повернути тестовий режим.'}
        {' '}Щоб додати людину, відкрийте її картку в розділі <a className="font-bold text-pink-800 hover:underline" href="#/patients">«Пацієнти»</a> і натисніть «Додати в тест». За Telegram ID — у боті.
      </p>
      {data.testers.length === 0 ? (
        <p className="rounded-card border border-dashed border-ink-line p-4 text-small text-ink-soft">Поки нікого.</p>
      ) : (
        <ul className="rounded-card border border-ink-line bg-surface-panel">
          {data.testers.map((t) => (
            <li key={t.ref} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-ink-line px-4 py-2.5 last:border-b-0 max-md:px-3">
              <div className="min-w-0 flex-1 basis-36">
                <p className="text-row font-bold">
                  {t.patients.length > 0
                    ? t.patients.map((p, i) => <span key={p.id}>{i > 0 && ', '}<a className="hover:text-pink-800 hover:underline" href={`#/patients/${encodeURIComponent(p.id)}`}>{p.name}</a></span>)
                    : nameOf(t)}
                </p>
                <p className="flex flex-wrap gap-x-2 text-micro text-ink-muted">
                  {t.patients.length > 0 && t.name && <span>Telegram: {t.name}</span>}
                  {t.username && <span>{t.username}</span>}
                  {t.staff && <span>працівник</span>}
                  {t.name && t.patients.length === 0 && <span className="font-bold text-status-attention-ink">картку не підключено, нагадувань не буде</span>}
                  {t.blocked && <span className="font-bold text-status-error">людина заблокувала бота</span>}
                </p>
              </div>
              {t.source === 'render'
                ? <span className="text-micro text-ink-muted" title="Змінна PATIENT_SEND_ALLOWLIST на Render">додано на сервері</span>
                : <button type="button" className="btn-secondary btn-xs" aria-label={`Прибрати з тесту: ${nameOf(t)}`} onClick={() => onRemove(t)}><UserMinus size={16} aria-hidden="true" />Прибрати</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const Skeleton = () => (
  <div className="grid gap-3" role="status" aria-label="Завантажуємо налаштування">
    {[24, 40, 40].map((h, i) => <span key={i} className={`block animate-pulse rounded-card bg-ink-line/60 ${h === 24 ? 'h-24' : 'h-40'}`} />)}
  </div>
);
