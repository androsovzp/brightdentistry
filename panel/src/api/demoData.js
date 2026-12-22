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

// ── Дзвінки: вигаданий розклад дня. Той самий день завжди однаковий, щоб демо можна було перевіряти
const DOCTORS = ['Тестова Ірина Петрівна', 'Прикладний Олексій Іванович', 'Зразкова Олена Миколаївна', 'Умовний Степан Андрійович'];
const FIRST = ['Марія', 'Олег', 'Наталія', 'Богдан', 'Світлана', 'Тарас', 'Катерина', 'Андрій', 'Дарина', 'Петро', 'Ірина', 'Юрій', 'Оксана', 'Максим'];
const LAST = ['Вигадана', 'Зразковий', 'Умовна', 'Тестовий', 'Пробна', 'Макетний', 'Шаблонна', 'Взірцевий', 'Прикладна', 'Демонстраційний'];
const TITLES = ['Консультація', 'Професійна гігієна', 'Контрольний огляд', 'Повторний прийом', 'Дитячий прийом'];
const LINE = ['todo', 'confirmed', 'todo', 'done', 'confirmed', 'todo', 'cc', 'done', 'todo', 'confirmed'];
const WHY = ['no_response', 'not_connected', 'waiting', 'call_me', 'undelivered', 'reschedule', 'no_reminder', 'cancel'];
const RES = ['ok', 'miss', 'ok', 'move', 'ok', 'cancel'];

export function buildCalls(key) {
  let seed = [...key].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 2147483647;
  const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const rows = [];
  let n = 0;
  DOCTORS.forEach((doctor, di) => {
    let t = 9 * 60 + di * 15;
    const count = 8 + rnd(5);
    for (let k = 0; k < count; k += 1) {
      n += 1;
      const kind = LINE[(n + rnd(3)) % LINE.length];
      const result = kind === 'done' ? RES[rnd(RES.length)] : null;
      const hh = String(Math.floor(t / 60)).padStart(2, '0');
      const mm = String(t % 60).padStart(2, '0');
      rows.push({
        visit: `demo-${key}-${n}`, at: Date.parse(`${key}T${hh}:${mm}:00+02:00`), doctorId: `d${di}`, doctor, title: TITLES[rnd(TITLES.length)],
        status: kind === 'cc' || result === 'ok' ? 'CONFIRMED' : 'PLANNED', statusLabel: kind === 'cc' || result === 'ok' ? 'Підтверджено' : 'Заплановано',
        patient: { id: `p${n}`, name: `${FIRST[rnd(FIRST.length)]} ${LAST[rnd(LAST.length)]}`, phones: [`3800000${String(n).padStart(5, '0')}`], card: String(10300 + n) },
        linked: kind !== 'todo' || rnd(3) > 0,
        kind: kind === 'cc' ? 'confirmed' : kind, confirmedBy: kind === 'cc' ? 'cc' : kind === 'confirmed' ? 'bot' : null,
        reason: kind === 'todo' || kind === 'done' ? WHY[rnd(WHY.length)] : null,
        mark: result ? { result, comment: null, staffId: [1, 2, 3][rnd(3)], at: Date.parse(`${key}T08:30:00+02:00`) - 86_400_000 } : null,
        version: result ? 1 : 0,
        needCc: Boolean(result && result !== 'ok' && rnd(2)),
        ccPending: false,
        calling: null,
      });
      t += [30, 30, 45, 60][rnd(4)];
    }
  });
  // Особливі випадки — у першого лікаря: родина з одним номером, пацієнт без телефону, колега саме дзвонить
  const first = rows.filter((r) => r.doctorId === 'd0' && r.kind === 'todo');
  if (first.length >= 4) {
    Object.assign(first[0].patient, { name: 'Марія Вигадана', phones: ['380000000090'] });
    Object.assign(first[1].patient, { name: 'Софія Вигадана', phones: ['380000000090'] });
    first[1].title = 'Дитячий прийом';
    Object.assign(first[2], { reason: 'not_connected', linked: false });
    first[2].patient.phones = [];
    first[3].calling = { staffId: 2, at: Date.now() - 2 * MIN };
  }
  return rows;
}

export function buildTasks(now) {
  const task = (id, reason, status, name, phone, visitDays, created, assigneeId = null, outcome = null) => ({
    id, reason, status, outcome, assigneeId, createdAt: now - created * MIN, updatedAt: now - created * MIN,
    patient: { id: `t${id}`, name, phones: phone ? [phone] : [] },
    visit: visitDays === null ? null : {
      at: Math.floor((now + visitDays * DAY) / DAY) * DAY + 8 * HOUR + (id % 4) * 30 * MIN, // 10:00–11:30 за Києвом doctor: DOCTORS[id % DOCTORS.length], title: 'Консультація', status: 'PLANNED', statusLabel: 'Заплановано', gone: false,
    },
  });
  return [
    task(1, 'call_me', 'open', 'Світлана Пробна', '380000000008', 6, 40),
    task(2, 'reschedule', 'in_progress', 'Петро Тестовий', '380000000003', 1, 120, ME),
    task(3, 'cancel', 'open', 'Андрій Макетний', '380000000006', 8, 200),
    task(4, 'call_me', 'in_progress', 'Олена Шаблонна', '380000000010', null, 900, 3),
    task(5, 'reschedule', 'open', 'Ірина Прикладна', null, 5, 1300),
    task(6, 'undelivered', 'done', 'Назар Модельний', '380000000014', 1, 2900, 2, 'Виконано: Ганна Тестова'),
    task(7, 'cancel', 'dismissed', 'Леся Ескізна', '380000000015', 0, 3000, ME, 'Відхилено: Вікторія Зразкова'),
  ];
}
