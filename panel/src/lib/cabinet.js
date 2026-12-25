// Блок «Кабінет пацієнта» в картці: слова для кожної людини, яку підключено до картки. Правила — services/panel_cabinet.py.
import { RELATION } from './patients.js';
import { plural } from './plural.js';
import { formatMoment } from './time.js';

const devices = (n) => plural(n, 'пристрій', 'пристрої', 'пристроїв');

// null — кабінет не підключено на сервері, показувати нічого
export function cabinetRow(chat, now) {
  const c = chat.cabinet;
  if (!c) return null;
  const who = chat.relation === 'guardian' ? `${chat.name} (${RELATION.guardian})` : chat.name;
  const seen = c.seenAt ? `Востаннє в кабінеті: ${formatMoment(c.seenAt, now)}` : 'Ще не заходили';
  const lines = [c.devices ? `${seen} · вхід діє: ${devices(c.devices)}` : seen];
  if (c.reason === 'adult') {
    return { who, open: false, status: 'Закрито', lines: [...lines, 'Дитині виповнилося 18, тож картку бачить лише вона сама.'], action: null };
  }
  if (c.reason === 'clinic') {
    const by = [c.closedAt && formatMoment(c.closedAt, now), c.closedBy].filter(Boolean).join(' · ');
    return { who, open: false, status: 'Закрито', lines: [...lines, `Доступ закрито${by ? `: ${by}` : ''}`], action: { open: true, label: 'Відкрити доступ' } };
  }
  if (!c.allowed) lines.push('Увійти поки не може: кабінет відкрито лише працівникам і тестувальникам.');
  return { who, open: true, status: c.allowed ? 'Відкрито' : 'Ще не відкрито', lines, action: { open: false, label: 'Закрити доступ' } };
}

export function cabinetQuestion(chat, open) {
  return open
    ? { title: 'Відкрити доступ?', action: 'Відкрити доступ', text: `${chat.name} знову бачитиме в кабінеті дані й візити цієї картки. Переконайтеся, що це та сама людина.` }
    : { title: 'Закрити доступ?', action: 'Закрити доступ', text: `${chat.name} більше не бачитиме цю картку в кабінеті: ні даних, ні візитів. Інші картки цієї людини, її розмова з клінікою, бот і нагадування лишаться. Якщо картку підключено помилково, попросіть людину від’єднати її в боті: «Мої візити» → «Мій профіль» → «Від’єднати картку».` };
}
