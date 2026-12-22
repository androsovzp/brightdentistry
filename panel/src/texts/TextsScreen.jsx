import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Bold, ChevronDown, ChevronLeft, ChevronRight, FileText, Info, Italic, Link2, Pencil, Plus, RefreshCw,
  RemoveFormatting, RotateCcw, Search,
} from 'lucide-react';
import { EmptyState, Modal } from '../components/ui.jsx';
import {
  check, diffWords, GROUP_LABEL, grouped, KIND_HINT, readable,
} from '../lib/texts.js';
import { formatVisit } from '../lib/time.js';
import { Preview } from './Preview.jsx';
import { RichField } from './RichField.jsx';

// #/texts — список, #/texts/GREETING — редактор тексту. Ті самі тексти й правила, що в «📝 Тексти бота» в боті.
export function TextsScreen({ api, route, navigate, notify, narrow, wide }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [drafts, setDrafts] = useState({}); // ключ → { value, base }: base — текст, з якого почали правити
  const [q, setQ] = useState('');
  const key = route[1] ? decodeURIComponent(route[1]) : null;

  const load = useCallback(async () => {
    try {
      setData(await api.texts());
      setError(null);
    } catch (e) { setError(e); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  // Незбережені зміни не губляться ні при переході між текстами, ні при закритті вкладки (браузер перепитає)
  const dirty = Object.keys(drafts).length > 0;
  useEffect(() => {
    if (!dirty) return undefined;
    const stop = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [dirty]);

  const setDraft = useCallback((k, value, base) => setDrafts((all) => {
    const next = { ...all };
    const from = all[k]?.base ?? base;
    if (value === from) delete next[k];
    else next[k] = { value, base: from };
    return next;
  }), []);
  const dropDraft = useCallback((k) => setDrafts(({ [k]: _, ...rest }) => rest), []);
  // «Лишити мою»: чернетка тепер іде від версії колеги, тож наступне «Зберегти» вже пройде
  const rebase = useCallback((k, base) => setDrafts((all) => {
    if (!all[k]) return all;
    const { [k]: draft, ...rest } = all;
    return draft.value === base ? rest : { ...rest, [k]: { value: draft.value, base } };
  }), []);
  const patch = useCallback((item) => setData((d) => ({ ...d, texts: d.texts.map((t) => (t.key === item.key ? item : t)) })), []);

  if (!data) {
    return error ? (
      <EmptyState icon={AlertTriangle} title="Не вдалося завантажити тексти" action={<button type="button" className="btn-secondary btn-xs" onClick={load}><RefreshCw size={16} aria-hidden="true" />Спробувати ще раз</button>}>
        {error.message}
      </EmptyState>
    ) : <Skeleton />;
  }
  const item = key && data.texts.find((t) => t.key === key);
  const list = <TextList data={data} drafts={drafts} current={key} q={q} setQ={setQ} />;
  const editor = key && !item ? (
    <EmptyState icon={FileText} title="Такого тексту немає" action={<a className="btn-secondary btn-xs" href="#/texts">До списку текстів</a>}>
      Можливо, його прибрали з бота.
    </EmptyState>
  ) : item ? (
    <Editor
      key={item.key} api={api} item={item} draft={drafts[item.key]} sample={data.sample} notify={notify} narrow={narrow} wide={wide}
      setDraft={setDraft} dropDraft={dropDraft} rebase={rebase} patch={patch} reload={load} navigate={navigate}
    />
  ) : (
    <EmptyState icon={FileText} title="Оберіть текст ліворуч">
      Зміни діють одразу після збереження. Стандартний текст завжди можна повернути.
    </EmptyState>
  );

  if (narrow) return <div className="flex min-h-0 flex-1 flex-col bg-surface-panel">{key ? editor : list}</div>;
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[18rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] xl:grid-cols-[theme(spacing.list)_minmax(0,1fr)]">
      {list}
      <div className="flex min-h-0 flex-col">{editor}</div>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-3 p-4" aria-busy="true" aria-label="Завантажуємо">
      {Array.from({ length: 8 }, (_, i) => <div key={i} className="h-10 animate-pulse rounded-thumb bg-surface-skeleton" />)}
    </div>
  );
}

// ── Список: розділи й тексти ───────────────────────────────
function TextList({ data, drafts, current, q, setQ }) {
  const groups = grouped(data, q.trim());
  const currentGroup = data.texts.find((t) => t.key === current)?.group;
  const [open, setOpen] = useState(() => new Set(currentGroup ? [currentGroup] : []));
  useEffect(() => { if (currentGroup) setOpen((s) => (s.has(currentGroup) ? s : new Set([...s, currentGroup]))); }, [currentGroup]);
  const toggle = (id) => setOpen((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return (
    <nav aria-label="Тексти бота" className="flex min-h-0 flex-col border-r border-ink-line bg-surface-panel max-md:border-r-0">
      <div className="border-b border-ink-line p-3">
        <label className="relative block">
          <span className="sr-only">Пошук тексту</span>
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
          <input type="search" className="field h-control pl-9 text-sm" placeholder="Назва або слово з тексту" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {groups.length === 0 && <p className="p-3 text-small text-ink-soft">Нічого не знайдено. Спробуйте інше слово.</p>}
        {groups.map((g) => {
          const expanded = Boolean(q.trim()) || open.has(g.id);
          const changed = g.items.filter((t) => t.changed).length;
          return (
            <section key={g.id} aria-label={g.label}>
              <button type="button" className="menu-item text-small" aria-expanded={expanded} onClick={() => toggle(g.id)}>
                {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate">{g.label}</span>
                <span className="text-micro font-medium text-ink-muted">{changed ? `змінено ${changed} з ${g.items.length}` : g.items.length}</span>
              </button>
              {expanded && (
                <ul className="mb-1 grid gap-px pl-6">
                  {g.items.map((t) => (
                    <li key={t.key}>
                      <a href={`#/texts/${t.key}`} aria-current={t.key === current ? 'true' : undefined}
                        className="flex min-h-row items-center gap-2 rounded-field px-2.5 py-1 text-small font-bold text-ink-soft hover:bg-surface-hover hover:text-ink aria-[current=true]:bg-surface-selected aria-[current=true]:text-pink-800"
                      >
                        <span className="min-w-0 flex-1">{t.label}</span>
                        {drafts[t.key] && <Pencil size={14} className="shrink-0 text-status-attention" aria-label="Є незбережені зміни" />}
                        {t.changed && <span className="list-row-dot" title="Відрізняється від стандартного"><span className="sr-only">Змінено</span></span>}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </nav>
  );
}

// ── Редактор ───────────────────────────────────────────────
function Editor({ api, item, draft, sample, notify, narrow, wide, setDraft, dropDraft, rebase, patch, reload, navigate }) {
  const value = draft?.value ?? item.value;
  const dirty = Boolean(draft);
  const conflict = draft && draft.base !== item.value; // поки людина правила, текст змінив колега
  const { error, warning } = dirty ? check(item, value) : {};
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null); // 'save' | 'reset' | 'link'
  const [tab, setTab] = useState('edit');
  const field = useRef(null);
  const vars = useMemo(() => item.placeholders.map((p) => p.name), [item.placeholders]);
  const labels = useMemo(() => Object.fromEntries(item.placeholders.map((p) => [p.name, p.label])), [item.placeholders]);
  const length = value.trim().length;
  const shownError = error || serverError;

  const change = (v) => {
    setServerError('');
    setDraft(item.key, v, item.value);
  };

  const run = async (action) => {
    setBusy(true);
    try {
      const res = action === 'save' ? await api.saveText(item.key, value, draft.base) : await api.resetText(item.key, item.value);
      patch(res.text);
      dropDraft(item.key);
      notify({
        text: res.telegram === false ? 'Збережено. Telegram поки не прийняв новий опис бота — він оновиться під час наступного запуску.'
          : action === 'reset' ? 'Повернуто стандартний текст. Пацієнти бачать його вже зараз.'
            : 'Збережено. Пацієнти бачать новий текст вже зараз.',
      });
    } catch (e) {
      if (e.detail === 'edited') {
        notify({ text: 'Цей текст щойно змінив колега. Ваші зміни лишилися в полі — порівняйте з його версією.' });
        await reload();
      } else if (e.detail === 'invalid') setServerError(e.message);
      else notify({ text: `Не вдалося: ${e.message}` });
    }
    setBusy(false);
  };

  const status = item.changedAt
    ? `Змінено ${formatVisit(item.changedAt)}${item.changedBy ? ` · ${item.changedBy}` : ''}`
    : 'Стандартний текст';
  const preview = <Preview item={item} value={value} sample={sample} />;

  const form = (
    <div className="grid content-start gap-3">
      {conflict && (
        <div role="alert" className="grid gap-2 rounded-thumb border border-status-attention-line bg-status-attention-soft p-3 text-small text-status-attention-ink">
          <p className="flex gap-1.5 font-bold"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />Поки ви редагували, цей текст змінив колега.</p>
          <p>Збережена зараз версія: «{readable(item.value, item.kind === 'html')}»</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary btn-xs" onClick={() => dropDraft(item.key)}>Взяти версію колеги</button>
            <button type="button" className="btn-ghost btn-xs" onClick={() => rebase(item.key, item.value)}>Лишити мою й зберегти поверх</button>
          </div>
        </div>
      )}
      {item.kind === 'html' && (
        <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Форматування і підстановки">
          <ToolButton icon={Bold} label="Жирний" onClick={() => field.current.bold()} />
          <ToolButton icon={Italic} label="Курсив" onClick={() => field.current.italic()} />
          <ToolButton icon={Link2} label="Посилання" onClick={() => setAsk('link')} />
          <ToolButton icon={RemoveFormatting} label="Без форматування" onClick={() => field.current.plain()} />
          {item.placeholders.length > 0 && <span className="ml-2 text-micro text-ink-muted">Вставити:</span>}
          {item.placeholders.map((p) => (
            <button key={p.name} type="button" className="btn-secondary btn-xs" title={`Підстановка {${p.name}}`}
              onMouseDown={(e) => e.preventDefault()} onClick={() => field.current.insertVar(p.name)}
            >
              <Plus size={14} aria-hidden="true" />{p.label}
            </button>
          ))}
        </div>
      )}
      {item.kind === 'html' ? (
        <RichField ref={field} value={value} vars={vars} labels={labels} onChange={change} invalid={Boolean(shownError)} aria-label="Текст повідомлення" aria-describedby={`${item.key}-hint`} />
      ) : item.kind === 'button' ? (
        <input className="field" value={value} onChange={(e) => change(e.target.value.replace(/\n/g, ' '))} aria-invalid={Boolean(shownError) || undefined} aria-label="Назва кнопки" aria-describedby={`${item.key}-hint`} />
      ) : (
        <textarea className="field h-auto min-h-[8.75rem] py-2.5 leading-relaxed" rows={item.limit > 200 ? 10 : 3} value={value} onChange={(e) => change(e.target.value)} aria-invalid={Boolean(shownError) || undefined} aria-label="Текст" aria-describedby={`${item.key}-hint`} />
      )}
      <div className="flex items-start justify-between gap-3">
        <div id={`${item.key}-hint`} className="min-w-0">
          {shownError ? <p className="field-error mt-0" role="alert"><AlertTriangle size={16} aria-hidden="true" />{shownError}</p>
            : warning ? <p className="field-hint mt-0 text-status-attention">{warning}. Зберегти можна, але пацієнт цих даних не побачить.</p>
              : <p className="field-hint mt-0">{KIND_HINT[item.kind](item.limit)}{item.placeholders.length > 0 && ' Підстановки бот замінює даними пацієнта.'}</p>}
        </div>
        <span className="len-counter shrink-0" data-over={length > item.limit} aria-label={`${length} з ${item.limit} символів`}>{length} / {item.limit}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary btn-xs" disabled={!dirty || Boolean(error) || busy} onClick={() => setAsk('save')}>Зберегти</button>
        <button type="button" className="btn-secondary btn-xs" disabled={!dirty || busy} onClick={() => { dropDraft(item.key); setServerError(''); }}>Скасувати зміни</button>
        {item.changed && (
          <button type="button" className="btn-ghost btn-xs ml-auto" disabled={busy} onClick={() => setAsk('reset')}><RotateCcw size={16} aria-hidden="true" />Повернути стандартний</button>
        )}
      </div>
      <p className="flex items-center gap-1.5 text-small text-ink-muted"><Info size={16} aria-hidden="true" />Збережений текст пацієнти побачать одразу, у наступному повідомленні бота.</p>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {narrow && (
        <div className="flex items-center gap-2 border-b border-ink-line bg-surface-panel px-2 py-1.5">
          <button type="button" className="btn-ghost btn-xs" onClick={() => navigate('texts')}><ChevronLeft size={16} aria-hidden="true" />До списку</button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={`mx-auto grid gap-4 p-4 max-md:p-3 ${wide ? 'max-w-content grid-cols-[minmax(0,1fr)_theme(spacing.aside-wide)] items-start' : 'max-w-chat'}`}>
          <div className="grid content-start gap-3">
            <header className="grid gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="mr-auto text-h3 font-extrabold">{item.label}</h2>
                {item.changed && <span className="status status-new"><Pencil aria-hidden="true" />Відрізняється від стандартного</span>}
              </div>
              <p className="text-small text-ink-soft">
                {GROUP_LABEL[item.group]} · {status}
                {dirty && <b className="text-pink-800"> · є незбережені зміни</b>}
              </p>
            </header>
            {narrow && (
              <div className="tabs -mx-3 px-3" role="tablist" aria-label="Редактор">
                <button type="button" role="tab" className="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>Редагувати</button>
                <button type="button" role="tab" className="tab" aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>Як побачить пацієнт</button>
              </div>
            )}
            {(!narrow || tab === 'edit') && form}
            {narrow && tab === 'preview' && preview}
            {!narrow && !wide && preview}
          </div>
          {wide && <div className="sticky top-0">{preview}</div>}
        </div>
      </div>
      {ask === 'save' && (
        <Compare
          title="Зберегти зміни?" action="Зберегти" before={item.value} after={value} html={item.kind === 'html'} labels={labels}
          onConfirm={() => run('save')} onClose={() => setAsk(null)}
        >
          Пацієнти побачать новий текст одразу, у наступному повідомленні бота.
        </Compare>
      )}
      {ask === 'reset' && (
        <Compare
          title="Повернути стандартний текст?" action="Повернути стандартний" before={item.value} after={item.standard} html={item.kind === 'html'} labels={labels}
          onConfirm={() => run('reset')} onClose={() => setAsk(null)}
        >
          {dirty ? 'Ваші незбережені зміни теж зникнуть. ' : ''}Пацієнти побачать стандартний текст одразу.
        </Compare>
      )}
      {ask === 'link' && <LinkDialog text={field.current?.selectedText() || ''} onInsert={(href, text) => field.current.link(href, text)} onClose={() => setAsk(null)} />}
    </div>
  );
}

function ToolButton({ icon: Icon, label, onClick }) {
  return (
    <button type="button" className="btn-secondary btn-xs btn-square" title={label} aria-label={label} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      <Icon size={16} aria-hidden="true" />
    </button>
  );
}

// Порівняння «було → стало» перед збереженням і поверненням стандартного
function Compare({ title, action, before, after, html, labels, children, onConfirm, onClose }) {
  // Підстановки — тими ж словами, що й на плашках у полі: {дата}, а не {date}
  const shown = (v) => readable(v, html).replace(/\{(\w+)\}/g, (m, n) => (labels[n] ? `{${labels[n]}}` : m));
  const parts = diffWords(shown(before), shown(after));
  const onlyFormat = parts.every((p) => p.type === 'same');
  return (
    <Modal title={title} onClose={onClose} className="max-w-[35rem]">
      <p className="text-row text-ink-soft">{children}</p>
      <div className="max-h-[40dvh] overflow-y-auto whitespace-pre-wrap break-words rounded-thumb border border-ink-line bg-surface-app p-3 text-row">
        {parts.map((p, k) => (p.type === 'same' ? <span key={k}>{p.text}</span>
          : p.type === 'del' ? <del key={k} className="rounded-sm bg-status-error-soft text-status-error-ink">{p.text}</del>
            : <ins key={k} className="rounded-sm bg-status-success-soft text-status-success no-underline">{p.text}</ins>))}
      </div>
      {onlyFormat ? <p className="text-small text-ink-soft">Слова ті самі — змінилося лише форматування.</p> : (
        <p className="flex gap-4 text-micro text-ink-soft">
          <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm bg-status-error-soft ring-1 ring-status-error-line" />прибрано</span>
          <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm bg-status-success-soft ring-1 ring-status-success" />додано</span>
        </p>
      )}
      <div className="confirm-actions">
        <button type="button" className="btn-secondary btn-xs" onClick={onClose}>Скасувати</button>
        <button type="button" className="btn-primary btn-xs" onClick={() => { onClose(); onConfirm(); }}>{action}</button>
      </div>
    </Modal>
  );
}

const LINK_OK = /^(https?|tg):\/\/\S+$/i;

function LinkDialog({ text: selected, onInsert, onClose }) {
  const [text, setText] = useState(selected);
  const [href, setHref] = useState('https://');
  const bad = href.length > 8 && !LINK_OK.test(href.trim());
  return (
    <Modal title="Посилання" onClose={onClose}>
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); onClose(); onInsert(href.trim(), text.trim() || href.trim()); }}>
        <label className="grid">
          <span className="field-label">Текст посилання</span>
          <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Напр., наш сайт" />
        </label>
        <label className="grid">
          <span className="field-label">Адреса</span>
          <input className="field" value={href} onChange={(e) => setHref(e.target.value)} inputMode="url" aria-invalid={bad || undefined} />
          {bad ? <span className="field-error"><AlertTriangle size={16} aria-hidden="true" />Адреса має починатися з https://</span>
            : <span className="field-hint">Пацієнт відкриє її в браузері.</span>}
        </label>
        <div className="confirm-actions">
          <button type="button" className="btn-secondary btn-xs" onClick={onClose}>Скасувати</button>
          <button type="submit" className="btn-primary btn-xs" disabled={!LINK_OK.test(href.trim())}>Вставити</button>
        </div>
      </form>
    </Modal>
  );
}
