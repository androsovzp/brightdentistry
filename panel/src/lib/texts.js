// «Тексти бота»: розмітка Telegram (parse_mode=HTML) ⇄ шматки тексту, перевірки як у бекенді, порівняння версій.
// Без DOM і React — щоб перевірити тестами в Node.

export const GROUP_LABEL = {
  start: 'Привітання й опис бота',
  menu: 'Головне меню й кнопки',
  book: 'Запис на прийом',
  care: 'Відділ турботи й відгуки',
  profile: 'Картка й візити',
  reminder: 'Нагадування',
  survey: 'Анкета після прийому',
  other: 'Інше',
};

export const KIND_HINT = {
  button: (limit) => `Кнопка: до ${limit} символів, один рядок, без форматування.`,
  plain: () => 'Звичайний текст, без форматування.',
  html: () => 'Можна жирний, курсив і посилання.',
};

// Позначки форматування: тег Telegram → назва позначки. Ті, яких немає на панелі інструментів, теж зберігаємо
const TAG_MARK = {
  b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', ins: 'u', s: 's', strike: 's', del: 's',
  code: 'code', pre: 'pre', 'tg-spoiler': 'spoiler', blockquote: 'quote', a: 'a', 'tg-emoji': 'emoji',
};
// Порядок вкладення під час збирання: зовнішні першими
export const MARKS = ['quote', 'pre', 'a', 'b', 'i', 'u', 's', 'spoiler', 'code', 'emoji'];
const MARK_TAG = { b: 'b', i: 'i', u: 'u', s: 's', code: 'code', pre: 'pre', spoiler: 'tg-spoiler', quote: 'blockquote' };

const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITY[e.toLowerCase()] ?? m;
});
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => escText(s).replace(/"/g, '&quot;');

const VAR = /\{(\w+)\}/g;

// Текст → шматки: { text, marks } | { var } | { br: true }. vars — назви підстановок цього тексту:
// лише вони стають «плашками», решта {…} лишаються текстом (і перевірка скаже, що їх не знає).
export function parse(value, { html = true, vars = [] } = {}) {
  const out = [];
  const pushText = (text, marks) => {
    let last = 0;
    for (const m of text.matchAll(VAR)) {
      if (!vars.includes(m[1])) continue;
      if (m.index > last) pushLines(text.slice(last, m.index), marks);
      out.push({ var: m[1], marks: { ...marks } });
      last = m.index + m[0].length;
    }
    if (last < text.length) pushLines(text.slice(last), marks);
  };
  const pushLines = (text, marks) => text.split('\n').forEach((line, k) => {
    if (k > 0) out.push({ br: true, marks: { ...marks } });
    if (line) out.push({ text: line, marks: { ...marks } });
  });
  if (!html) {
    pushText(value, {});
    return out;
  }
  const stack = [];
  const marksNow = () => Object.fromEntries(stack.filter((m) => m.mark).map((m) => [m.mark, m.value]));
  const re = /<(\/?)([a-z][\w-]*)([^>]*)>/gi;
  let last = 0;
  for (const m of value.matchAll(re)) {
    if (m.index > last) pushText(decode(value.slice(last, m.index)), marksNow());
    last = m.index + m[0].length;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const at = stack.findLastIndex((x) => x.tag === tag);
      if (at >= 0) stack.splice(at, 1);
      continue;
    }
    let mark = TAG_MARK[tag];
    const attr = (name) => decode(new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(m[3])?.[1] ?? '');
    let markValue = true;
    if (tag === 'span') mark = /tg-spoiler/.test(m[3]) ? 'spoiler' : undefined;
    if (mark === 'a') markValue = attr('href');
    if (mark === 'emoji') markValue = attr('emoji-id');
    if (mark === 'code' && attr('class')) markValue = attr('class');
    stack.push({ tag, mark, value: markValue });
  }
  if (last < value.length) pushText(decode(value.slice(last)), marksNow());
  return out;
}

function open(mark, value) {
  if (mark === 'a') return `<a href="${escAttr(value)}">`;
  if (mark === 'emoji') return `<tg-emoji emoji-id="${escAttr(value)}">`;
  if (mark === 'code' && typeof value === 'string') return `<code class="${escAttr(value)}">`;
  return `<${MARK_TAG[mark]}>`;
}
const close = (mark) => `</${mark === 'a' ? 'a' : mark === 'emoji' ? 'tg-emoji' : MARK_TAG[mark]}>`;
const content = (p) => (p.br ? '\n' : p.var ? `{${p.var}}` : p.text);

// Шматки → текст для збереження. Відкриті теги — у стеку: закриваємо лише згори, тож вкладення завжди правильне,
// і Telegram прийме будь-яку комбінацію; спільне форматування сусідніх шматків не розривається.
export function serialize(parts, { html = true } = {}) {
  if (!html) return parts.map(content).join('');
  let out = '';
  const stack = []; // [позначка, значення]
  for (const p of parts) {
    const marks = p.marks || {};
    let keep = 0;
    while (keep < stack.length && marks[stack[keep][0]] === stack[keep][1]) keep += 1;
    while (stack.length > keep) out += close(stack.pop()[0]);
    for (const k of MARKS) {
      if (marks[k] && !stack.some(([s]) => s === k)) {
        out += open(k, marks[k]);
        stack.push([k, marks[k]]);
      }
    }
    out += p.br || p.var ? content(p) : escText(p.text);
  }
  while (stack.length) out += close(stack.pop()[0]);
  return out;
}

// Що бачить людина: без розмітки, підстановки як {date}. Для порівняння версій
export const readable = (value, html = true) => serialize(parse(value, { html }), { html: false });

// ── Перевірка: ті самі правила, що в бекенді (services/texts_store.validate) ──────────
export function check(item, value) {
  const v = value.trim();
  if (!v) return { error: 'Текст порожній' };
  if (v.length > item.limit) return { error: `Задовгий текст: ${v.length} символів, можна до ${item.limit}` };
  if (item.kind === 'button' && v.includes('\n')) return { error: 'Назва кнопки має бути в один рядок' };
  if (!item.placeholders.length) return {};
  const allowed = item.placeholders.map((p) => p.name);
  const used = new Set([...v.matchAll(VAR)].map((m) => m[1]));
  const unknown = [...used].filter((n) => !allowed.includes(n));
  if (unknown.length) {
    const near = unknown.map((u) => allowed.find((a) => a.slice(0, 3) === u.slice(0, 3))).find(Boolean);
    return { error: `Невідома підстановка ${unknown.map((u) => `{${u}}`).join(', ')}.${near ? ` Можливо, {${near}}?` : ''}` };
  }
  if (/[{}]/.test(v.replace(VAR, ''))) return { error: 'Фігурні дужки { } тут лише для підстановок. Перевірте, що кожна дужка закрита' };
  const missing = item.placeholders.filter((p) => !used.has(p.name));
  return missing.length ? { warning: `У тексті немає: ${missing.map((p) => `${p.label} {${p.name}}`).join(', ')}` } : {};
}

// ── Порівняння «було / стало» за словами ────────────────────────────────────────────
export function diffWords(before, after) {
  // Слово разом із пробілом перед ним; порівнюємо самі слова, тож зайвий пробіл не робить слово «іншим»
  const words = (t) => {
    const out = t.match(/\s*\S+/g) || [];
    const tail = t.slice(out.join('').length);
    if (tail && out.length) out[out.length - 1] += tail;
    return out;
  };
  const a = words(before);
  const b = words(after);
  const same = (x, y) => x.trim() === y.trim();
  // Найдовша спільна послідовність; тексти короткі (до 3500 символів), таблиця вміщується
  const n = a.length;
  const m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) lcs[i][j] = same(a[i], b[j]) ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const out = [];
  const push = (type, text) => {
    if (out.at(-1)?.type === type) out.at(-1).text += text;
    else out.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && same(a[i], b[j])) { push('same', b[j]); i += 1; j += 1; }
    else if (i < n && (j === m || lcs[i + 1][j] >= lcs[i][j + 1])) { push('del', a[i]); i += 1; }
    else { push('add', b[j]); j += 1; }
  }
  return out;
}

// Пошук у списку: за назвою й за самим текстом, без урахування регістру
export function matches(item, q) {
  if (!q) return true;
  const needle = q.toLocaleLowerCase('uk');
  return item.label.toLocaleLowerCase('uk').includes(needle) || readable(item.value, item.kind === 'html').toLocaleLowerCase('uk').includes(needle);
}

export function grouped(data, q = '') {
  return data.groups.map((id) => ({
    id, label: GROUP_LABEL[id] || id, items: data.texts.filter((t) => t.group === id && matches(t, q)),
  })).filter((g) => g.items.length);
}
