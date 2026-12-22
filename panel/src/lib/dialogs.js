// Правила черг і статусів «Діалогів». Без React, щоб перевіряти тестами.
export const LATE_AFTER_MIN = 20; // скільки чекає пацієнт, перш ніж час у черзі стає червоним
export const REPLY_LIMIT = 3500; // як у боті

export const QUEUES = {
  unassigned: 'Без відповідального',
  mine: 'Мої',
  others: 'У колег',
  closed: 'Закриті',
};

// Кожна розмова завжди рівно в одній черзі.
export function queueOf(dialog, meId) {
  if (dialog.status === 'closed') return 'closed';
  if (!dialog.assigneeId) return 'unassigned';
  return dialog.assigneeId === meId ? 'mine' : 'others';
}

// Хто веде розмову. Закриту не веде ніхто: відповісти може кожен (як у боті).
export const leaderOf = (dialog) => (dialog.status === 'closed' ? null : dialog.assigneeId ?? null);

// Розмову веде колега: читати можна, писати — ні.
export const isForeign = (dialog, meId) => ![null, meId].includes(leaderOf(dialog));

const isMessage = (item) => item.dir === 'in' || item.dir === 'out';

export function lastMessage(dialog) {
  return dialog.items.findLast(isMessage) || null;
}

// Відколи пацієнт чекає: перше його повідомлення після останньої доставленої відповіді.
export function waitingSince(dialog) {
  if (!dialog.awaitingReply) return null;
  let since = null;
  for (let i = dialog.items.length - 1; i >= 0; i -= 1) {
    const item = dialog.items[i];
    if (item.kind === 'closed' || (item.dir === 'out' && item.delivery === 'ok')) break;
    if (item.dir === 'in') since = item.at;
  }
  // Відповідь пішла, поки приходило ще одне повідомлення: воно стоїть перед нею, але досі чекає
  return since ?? dialog.items.findLast((i) => i.dir === 'in')?.at ?? null;
}

const lastActivity = (dialog) => dialog.items.at(-1)?.at ?? 0;

// 'waiting' — спершу ті, хто чекає найдовше; 'recent' — за останньою подією.
export function sortDialogs(dialogs, mode = 'waiting') {
  return [...dialogs].sort((a, b) => {
    if (mode === 'waiting') {
      const wa = waitingSince(a);
      const wb = waitingSince(b);
      if (wa && wb) return wa - wb;
      if (wa || wb) return wa ? -1 : 1;
    }
    return lastActivity(b) - lastActivity(a);
  });
}

export function statusOf(dialog) {
  if (dialog.status === 'closed') return 'closed';
  return dialog.status === 'new' ? 'new' : 'in_work';
}

// Один бейдж у рядку черги: найважливіше для дії.
export function rowBadge(dialog) {
  if (dialog.status === 'closed') return 'closed';
  const last = lastMessage(dialog);
  if (last?.dir === 'out' && last.delivery === 'failed') return 'failed';
  if (dialog.status === 'new') return 'new';
  return dialog.awaitingReply ? 'awaiting' : 'in_work';
}

// Лічильник у меню: що потребує моєї дії.
export function needsReplyCount(dialogs, meId) {
  return dialogs.filter((d) => d.awaitingReply && ['unassigned', 'mine'].includes(queueOf(d, meId))).length;
}

// Вкладення у відповіді. Межі ті самі, що в бекенді (services/media.py, uploads.py)
export const CAPTION_LIMIT = 900;
export const FILE_LIMIT = 50 * 1024 * 1024;
export const FILES_LIMIT = 10;

// Відповідь із файлами — кілька повідомлень: текст стає підписом першого файлу, а задовгий іде перед ними окремо.
export function splitReply(text, files = []) {
  if (!files.length) return [{ text }];
  const lead = text.length > CAPTION_LIMIT;
  const parts = files.map((file, i) => ({ text: i === 0 && !lead ? text : '', file, signed: i === 0 && !lead }));
  return lead ? [{ text }, ...parts] : parts;
}

export function formatSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',').replace(',0', '')} МБ`;
}
export const formatDuration = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const MEDIA = { photo: 'Фото', document: 'Документ', voice: 'Голосове повідомлення', video: 'Відео', video_note: 'Відеоповідомлення', audio: 'Аудіо', sticker: 'Стікер' };
export const mediaLabel = (media) => MEDIA[media?.type] || 'Вкладення';

export const shortName = (name) => {
  const [first, second] = name.split(' ');
  return second ? `${first} ${second[0]}.` : first;
};
export const initials = (name) => name.split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();

export function previewText(dialog, meId, staffById) {
  const last = lastMessage(dialog);
  if (!last) return '';
  const body = last.text || (last.media ? [mediaLabel(last.media), last.media.name || (last.media.duration && formatDuration(last.media.duration))].filter(Boolean).join(' · ') : '');
  if (last.dir === 'in') return body;
  const who = last.staffId === meId ? 'Ви' : shortName(staffById[last.staffId]?.name || 'Колега');
  return `${who}: ${body}`;
}

const fold = (s) => s.toLocaleLowerCase('uk').replace(/[’ʼ`]/g, "'");

export function matchesQuery(dialog, query) {
  const q = fold(query.trim());
  if (!q) return true;
  const digits = q.replace(/\D/g, '');
  if (digits.length >= 3 && /^[\d\s()+-]+$/.test(q)) {
    return (dialog.patient.phones || []).some((p) => p.replace(/\D/g, '').includes(digits)) || (dialog.patient.card || '').includes(digits);
  }
  return fold(dialog.patient.name).includes(q) || dialog.items.some((i) => isMessage(i) && i.text && fold(i.text).includes(q));
}
