export function size(bytes) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',').replace(',0', '')} МБ`;
}
export const duration = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const LABEL = { photo: 'Фото', document: 'Документ', voice: 'Голосове повідомлення', video: 'Відео', video_note: 'Відеоповідомлення', audio: 'Аудіо', sticker: 'Стікер' };
export const label = (media) => media.name || LABEL[media.type] || 'Вкладення';
