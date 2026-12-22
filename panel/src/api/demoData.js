// Усі люди, телефони й розмови вигадані. Справжніх даних тут бути не може: репозиторій публічний.
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const ME = 1;

export const STAFF = [
  { id: 1, name: 'Вікторія Зразкова', role: 'admin', active: true },
  { id: 2, name: 'Ганна Тестова', role: 'admin', active: true, duty: true },
  { id: 3, name: 'Степан Прикладний', role: 'admin', active: true },
  { id: 4, name: 'Олена Шаблонна', role: 'head', active: true },
  { id: 5, name: 'Роман Колишній', role: 'admin', active: false },
];

export const SOURCES = ['Instagram', 'Google Maps', 'Платна реклама', 'Рекомендація знайомих', 'Направлення лікаря', 'Партнери']
  .map((label, i) => ({ id: i + 1, label }));

let seq = 1000;
export const nextId = () => (seq += 1);

export function buildDialogs(now) {
  const ago = (min) => now - min * MIN;
  const inn = (min, text, media) => ({ id: nextId(), dir: 'in', at: ago(min), text, media });
  const out = (min, text, staffId = ME, extra) => ({ id: nextId(), dir: 'out', at: ago(min), text, staffId, delivery: 'ok', ...extra });
  const ev = (min, kind, staffId, extra) => ({ id: nextId(), dir: 'event', kind, at: ago(min), staffId, ...extra });
  const visit = (days, time, doctor, status = 'Заплановано') => {
    const [h, m] = time.split(':').map(Number);
    const d = new Date(now + days * DAY);
    d.setHours(h, m, 0, 0);
    return { at: d.getTime(), doctor, status };
  };
  const patient = (name, n, extra) => ({
    name, phones: [`+380 00 000 00 ${String(n).padStart(2, '0')}`], card: String(10200 + n * 13), birthday: '14.05.1988',
    telegram: true, linked: true, blocked: false, preferred: 'Telegram', tags: [], writer: 'self', ...extra,
  });
  let id = 70;
  const dialog = (p, status, assigneeId, items, extra) => {
    const last = items.findLast((i) => i.dir === 'in' || i.dir === 'out');
    const awaitingReply = status !== 'closed' && last?.dir === 'in' && !extra?.answered;
    return { id: (id += 1), patient: p, status, assigneeId, items, awaitingReply, unread: awaitingReply, source: null, sourceId: null, ...extra };
  };
  const simple = (name, n, min, text, reply) => dialog(patient(name, n), 'in_work', ME, [
    inn(min + 9, text), ev(min + 6, 'taken', ME), out(min, reply),
  ]);

  return [
    // без відповідального
    dialog(patient('Марія Вигадана', 1, { visit: visit(1, '09:00', 'Тестова Ірина Петрівна'), reminder: 'reschedule', preferred: 'Telegram, після 17:00', tags: ['постійна'], alsoWritesFor: 'Софія Вигадана' }), 'new', null, [
      ev(26, 'opened'),
      inn(26, 'Добрий день. У мене візит завтра о 09:00 до лікаря Тестової.'),
      inn(25, 'Чи можна перенести візит на четвер після 16:00? Раніше не встигаю з роботи, а завтра не відпустять.'),
    ]),
    dialog(patient('Олег Зразковий', 2, { card: null, birthday: null, linked: false, username: '@user_00071' }), 'new', null, [
      ev(18, 'opened'), inn(18, 'Добрий день, де можна припаркуватися біля клініки?'),
    ], { source: 'Instagram', sourceId: 1 }),
    dialog(patient('Світлана Пробна', 3), 'new', null, [ev(7, 'opened'), inn(7, 'А можна оплатити карткою на місці?')]),
    dialog(patient('Ірина Прикладна', 4), 'new', null, [ev(3, 'opened'), inn(3, 'Скільки коштує консультація?')]),

    // мої
    dialog(patient('Наталія Довгопрізвищна-Вигаданська', 7, { visit: visit(1, '09:30', 'Тестова Ірина Петрівна', 'Підтверджено') }), 'in_work', ME, [
      inn(44, 'Добрий день. Хочу оплатити консультацію заздалегідь, як це зробити?'),
      ev(40, 'taken', ME),
      out(38, 'Можна оплатити на місці карткою або переказом за реквізитами, які я надішлю нижче.'),
      inn(12, 'Надіслала фото квитанції про оплату', { type: 'photo', mime: 'image/jpeg', size: 1_258_000, w: 900, h: 1200, thumb: true }),
    ]),
    dialog(patient('Катерина Взірцева-Довгопрізвищна', 8), 'in_work', ME, [
      inn(50, 'Вітаю, підкажіть графік роботи'), ev(48, 'taken', ME), out(47, 'Добрий день. Працюємо з понеділка до суботи, з 9:00 до 20:00.'),
      inn(6, 'Чи працюєте ви 31 грудня?'),
    ]),
    dialog(patient('Андрій Макетний', 10), 'in_work', ME, [
      inn(90, 'Хочу уточнити час візиту'), ev(80, 'taken', ME), out(79, 'Підкажіть, будь ласка, на яке прізвище запис?'),
      inn(4, '', { type: 'voice', mime: 'audio/ogg', size: 98_000, duration: 24 }),
    ]),
    dialog(patient('Богдан Умовний', 5, { birthday: '02.09.1979', visit: visit(3, '10:30', 'Прикладний Олексій Іванович'), reminder: 'confirm', tags: ['перший візит'] }), 'in_work', ME, [
      ev(31, 'opened'),
      inn(31, 'Добрий день. Підкажіть, будь ласка, чи потрібно щось брати з собою на консультацію?'),
      ev(28, 'taken', ME),
      out(26, 'Добрий день. Візьміть, будь ласка, документ, що посвідчує особу. Якщо є направлення — його теж.'),
      inn(23, 'А о котрій краще приїхати, якщо візит о 10:30?'),
      out(22, 'Достатньо за 10 хвилин до початку.'),
      inn(15, 'Дякую, буду вчасно'),
      out(14, 'Чекаємо на вас.'),
    ], { source: 'Instagram', sourceId: 1 }),
    dialog(patient('Катерина Взірцева', 9, { blocked: true, reminder: 'failed', preferred: 'Дзвінок, 10:00–18:00', visit: visit(2, '12:00', 'Прикладний Олексій Іванович') }), 'in_work', ME, [
      inn(30, 'Нагадайте, будь ласка, адресу клініки'), ev(25, 'taken', ME),
      out(22, 'Адреса клініки: вул. Вигадана, 1. Вхід з двору.', ME, { delivery: 'failed', error: 'пацієнт заблокував бота' }),
    ], { answered: true }),
    simple('Олена Паперова', 11, 25, 'Як до вас зайти?', 'Вхід з двору, другий поверх.'),
    dialog(patient('Тарас Демонстраційний', 12, { phones: [], preferred: 'Лише Telegram' }), 'in_work', ME, [
      inn(52, 'Можна записатися на середу, на ранок?'), ev(45, 'taken', ME), out(40, 'Записали вас на середу, 10:30.'),
    ]),
    dialog(patient('Петро Тестовий', 13), 'in_work', ME, [
      inn(112, 'Надсилаю направлення', { type: 'document', name: 'направлення.pdf', size: 348_000 }), ev(111, 'taken', ME), out(110, 'Дякуємо, отримали.'),
    ]),
    simple('Назар Модельний', 14, 130, 'О котрій мій візит сьогодні?', 'Чекаємо вас о 15:00.'),
    simple('Леся Ескізна', 15, 152, 'Чи є у вас парковка?', 'Так, парковка є у дворі.'),
    simple('Христина Типова', 16, 180, 'Надішліть, будь ласка, адресу', 'Надіслали вам адресу і схему проїзду.'),
    simple('Денис Примірний', 17, 255, 'Дякую за допомогу', 'Гарного дня.'),

    // у колег
    dialog(patient('Роман Шаблонний', 18), 'in_work', 2, [
      inn(40, 'Чи потрібна довідка для басейну?'), ev(38, 'taken', 2), out(36, 'Так, зробимо на візиті.', 2), inn(19, 'Дякую, все зрозуміло'), out(18, 'Будь ласка.', 2),
    ]),
    dialog(patient('Софія Знакова', 19), 'in_work', 3, [
      inn(60, 'Є вільний час цього тижня?'), ev(55, 'taken', 3), out(54, 'Є п\'ятниця, 11:00.', 3), inn(9, 'Можна на суботу?'),
    ], { unread: false }),
    dialog(patient('Артем Нарисний', 20), 'in_work', 4, [inn(80, 'Затримуюся на 10 хвилин'), ev(79, 'taken', 4), out(78, 'Чекаємо вас.', 4)]),

    // закриті
    dialog(patient('Юрій Зразок', 21, { visit: visit(3, '14:00', 'Зразкова Олена Миколаївна') }), 'closed', ME, [
      inn(1300, 'Дякую за допомогу'), out(1297, 'Будь ласка, гарного дня.'), ev(1295, 'closed', ME),
    ]),
    dialog(patient('Галина Схематична', 22), 'closed', 2, [
      inn(2900, 'Скасуйте, будь ласка, мій запис'), ev(2895, 'taken', 2), out(2890, 'Запис скасовано.', 2), ev(2889, 'closed', 2),
    ]),
  ];
}
