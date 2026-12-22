import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { MARKS, parse, serialize } from '../lib/texts.js';

// Поле з форматуванням для текстів, які бот надсилає з розміткою Telegram (жирний, курсив, посилання).
// Поле некероване: React не перемальовує його на кожну літеру, інакше курсор стрибав би. Перемальовуємо,
// лише коли значення прийшло ззовні (інший текст, «Скасувати зміни», версія колеги).
// Підстановки ({date}) — «плашки» з contenteditable=false: стираються лише цілком.

const MARK_EL = { b: 'b', i: 'i', u: 'u', s: 's', code: 'code', a: 'a' }; // решта — <span data-mark>

function markOf(el) {
  const tag = el.tagName;
  if (tag === 'B' || tag === 'STRONG') return { b: true };
  if (tag === 'I' || tag === 'EM') return { i: true };
  if (tag === 'U' || tag === 'INS') return { u: true };
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') return { s: true };
  if (tag === 'CODE') return { code: el.dataset.value || true };
  if (tag === 'A') return el.getAttribute('href') ? { a: el.getAttribute('href') } : {};
  if (el.dataset.mark) return { [el.dataset.mark]: el.dataset.value || true };
  // Браузер іноді ставить стиль замість тегу (після вставки чи стирання)
  const out = {};
  if (el.style?.fontWeight === 'bold' || Number(el.style?.fontWeight) >= 600) out.b = true;
  if (el.style?.fontStyle === 'italic') out.i = true;
  return out;
}

const isBlock = (el) => el.tagName === 'DIV' || el.tagName === 'P';

// DOM → шматки (lib/texts.js)
export function readDom(root) {
  const parts = [];
  const walk = (node, marks) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.data.replace(/\u200b/g, '').replace(/\u00a0/g, ' ');
        if (text) parts.push({ text, marks });
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.dataset.var) {
          parts.push({ var: child.dataset.var, marks });
        } else if (child.tagName === 'BR') {
          parts.push({ br: true, marks });
        } else if (isBlock(child)) {
          // Рядок-блок (браузер робить його після вставки): новий рядок перед ним; порожній <div><br></div> — один рядок
          if (parts.length && !parts.at(-1).br) parts.push({ br: true, marks: {} });
          if (child.childNodes.length === 1 && child.firstChild.tagName === 'BR') parts.push({ br: true, marks: {} });
          else walk(child, { ...marks, ...markOf(child) });
        } else {
          walk(child, { ...marks, ...markOf(child) });
        }
      }
    }
  };
  walk(root, {});
  if (parts.at(-1)?.br) parts.pop(); // останній <br> лише тримає курсор на порожньому рядку
  return parts;
}

function chip(name, labels) {
  const el = document.createElement('span');
  el.className = `var-chip${labels[name] ? '' : ' var-chip-bad'}`;
  el.contentEditable = 'false';
  el.dataset.var = name;
  el.title = `Підстановка {${name}}`;
  el.textContent = labels[name] || name;
  return el;
}

function wrap(node, marks) {
  let out = node;
  for (const k of [...MARKS].reverse()) {
    if (!marks[k]) continue;
    const el = document.createElement(MARK_EL[k] || 'span');
    if (k === 'a') el.setAttribute('href', marks[k]);
    else if (!MARK_EL[k]) el.dataset.mark = k;
    if (typeof marks[k] === 'string' && k !== 'a') el.dataset.value = marks[k];
    el.append(out);
    out = el;
  }
  return out;
}

function render(root, parts, labels) {
  const nodes = parts.map((p) => wrap(
    p.br ? document.createElement('br') : p.var ? chip(p.var, labels) : document.createTextNode(p.text), p.marks || {},
  ));
  if (parts.at(-1)?.br || parts.at(-1)?.var) nodes.push(parts.at(-1).br ? document.createElement('br') : document.createTextNode('\u200b'));
  root.replaceChildren(...nodes);
}

export const RichField = forwardRef(({ value, vars, labels, onChange, invalid, ...aria }, ref) => {
  const el = useRef(null);
  const shown = useRef(null); // значення, яке зараз у полі
  const range = useRef(null); // останнє виділення в полі: кнопки панелі інструментів забирають фокус

  useLayoutEffect(() => {
    if (value === shown.current) return;
    render(el.current, parse(value, { vars }), labels);
    shown.current = value;
  }, [value, vars, labels]);

  const emit = () => {
    const next = serialize(readDom(el.current));
    shown.current = next;
    onChange(next);
  };
  const remember = () => {
    const sel = document.getSelection();
    if (sel.rangeCount && el.current.contains(sel.anchorNode)) range.current = sel.getRangeAt(0).cloneRange();
  };
  const restore = () => {
    el.current.focus();
    const sel = document.getSelection();
    if (range.current && el.current.contains(range.current.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(range.current);
    }
    return sel;
  };
  const insertNode = (node) => {
    const sel = restore();
    let r = sel.rangeCount && el.current.contains(sel.anchorNode) ? sel.getRangeAt(0) : null;
    if (!r) {
      r = document.createRange();
      r.selectNodeContents(el.current);
      r.collapse(false);
    }
    r.deleteContents();
    r.insertNode(node);
    // Після «плашки» в кінці рядка курсор інакше не стає
    const after = document.createTextNode('\u200b');
    node.after(after);
    r.setStart(after, 1);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    emit();
  };
  const command = (name, arg) => {
    restore();
    document.execCommand('styleWithCSS', false, false);
    document.execCommand(name, false, arg);
    emit();
  };

  useImperativeHandle(ref, () => ({
    bold: () => command('bold'),
    italic: () => command('italic'),
    plain: () => { command('removeFormat'); command('unlink'); },
    selectedText: () => (range.current && !range.current.collapsed ? range.current.toString() : ''),
    link(href, text) {
      const a = document.createElement('a');
      a.setAttribute('href', href);
      a.textContent = text;
      insertNode(a);
    },
    insertVar: (name) => insertNode(chip(name, labels)),
    focus: () => el.current.focus(),
  }));

  return (
    <div
      ref={el} className="bot-editor whitespace-pre-wrap break-words outline-none focus:border-pink-600 focus:ring-[3px] focus:ring-pink-100"
      contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-invalid={invalid || undefined} {...aria}
      onInput={emit} onKeyUp={remember} onMouseUp={remember} onBlur={remember}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { // новий рядок — <br>, а не <div>: так і в Telegram
          e.preventDefault();
          document.execCommand('insertLineBreak');
          emit();
        }
      }}
      onPaste={(e) => { // лише текст: чуже форматування й стилі з Word Telegram не прийме
        e.preventDefault();
        const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
        text.split('\n').forEach((line, k) => {
          if (k > 0) document.execCommand('insertLineBreak');
          if (line) document.execCommand('insertText', false, line);
        });
        emit();
      }}
      onDrop={(e) => e.preventDefault()}
    />
  );
});
RichField.displayName = 'RichField';
