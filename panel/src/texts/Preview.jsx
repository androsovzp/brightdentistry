import { MARKS, parse } from '../lib/texts.js';

// «Так побачить пацієнт»: повідомлення в Telegram. Замість підстановок — приклад із сервера.
const MARK_EL = {
  b: (c) => <strong>{c}</strong>,
  i: (c) => <em>{c}</em>,
  u: (c) => <u>{c}</u>,
  s: (c) => <s>{c}</s>,
  code: (c) => <code className="rounded bg-surface-app px-1 font-mono text-[0.92em]">{c}</code>,
  pre: (c) => <code className="block rounded bg-surface-app px-1.5 py-1 font-mono text-[0.92em]">{c}</code>,
  spoiler: (c) => <span className="rounded bg-ink/15">{c}</span>,
  quote: (c) => <span className="block border-l-[3px] border-tg-key pl-2">{c}</span>,
  a: (c) => <span className="text-tg-key underline">{c}</span>,
  emoji: (c) => c,
};

export function Message({ value, html, vars, sample }) {
  return (
    <span className="whitespace-pre-wrap break-words">
      {parse(value, { html, vars }).map((p, k) => {
        let node = p.br ? '\n' : p.var ? sample[p.var] ?? `{${p.var}}` : p.text;
        for (const m of [...MARKS].reverse()) if (p.marks?.[m]) node = MARK_EL[m](node);
        // Шматки не переставляються, тож номер — надійний ключ
        return <span key={k}>{node}</span>;
      })}
    </span>
  );
}

export function Preview({ item, value, sample }) {
  const html = item.kind === 'html';
  const vars = item.placeholders.map((p) => p.name);
  const text = value.trim();
  let body;
  if (item.kind === 'button') {
    body = (
      <>
        <div className="tg-bubble text-ink-muted">Повідомлення бота</div>
        <div className="tg-key max-w-[92%] truncate">{text || ' '}</div>
      </>
    );
  } else if (item.key === 'BOT_DESCRIPTION') {
    body = (
      <div className="tg-bubble mx-auto grid max-w-full gap-1 text-center">
        <strong className="text-small">Що вміє цей бот?</strong>
        <span className="text-left"><Message value={text} html={false} vars={vars} sample={sample} /></span>
      </div>
    );
  } else if (item.key === 'BOT_SHORT_DESCRIPTION') {
    body = (
      <div className="tg-bubble grid max-w-full gap-0.5">
        <span className="text-micro text-ink-muted">Про бота</span>
        <Message value={text} html={false} vars={vars} sample={sample} />
      </div>
    );
  } else {
    body = (
      <div className="tg-bubble">
        <Message value={text} html={html} vars={vars} sample={sample} />
        <span className="float-right ml-3 mt-1 text-micro text-ink-muted">10:00</span>
      </div>
    );
  }
  return (
    <section className="tg-preview" aria-label="Так побачить пацієнт">
      <span className="text-micro font-extrabold text-tg-key">Так побачить пацієнт</span>
      {body}
      {item.placeholders.length > 0 && <span className="text-micro text-tg-key">Замість підстановок — приклад</span>}
    </section>
  );
}
