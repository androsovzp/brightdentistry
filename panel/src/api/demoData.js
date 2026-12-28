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
      at: Math.floor((now + visitDays * DAY) / DAY) * DAY + 8 * HOUR + (id % 4) * 30 * MIN, // 10:00–11:30 за Києвом
      doctor: DOCTORS[id % DOCTORS.length], title: 'Консультація', status: 'PLANNED', statusLabel: 'Заплановано', gone: false,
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

// Скасовані й перенесені візити. Перші — щойно помічені, у частини давніших причину вже вказано
export function buildCancels(now) {
  let seed = 4021;
  const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const why = ['illness', 'plans', 'illness', 'time', 'other_clinic', 'plans', 'price', 'no_contact', 'clinic', 'other'];
  const moved = ['time', 'illness', 'plans', 'clinic'];
  const today = Math.floor(now / DAY) * DAY;
  const list = Array.from({ length: 34 }, (_, i) => {
    const kind = i % 5 === 2 || i % 5 === 4 ? 'moved' : 'cancelled';
    const back = Math.floor(i * 0.8); // скільки днів тому помітили
    const noticedAt = i < 24 ? now - back * DAY - (20 + rnd(200)) * MIN : null;
    const done = i > 7 && rnd(5) > 0 && (kind === 'cancelled' || rnd(2) > 0);
    const reason = kind === 'moved' ? moved[rnd(moved.length)] : why[rnd(why.length)];
    return {
      visit: `gone-${i}`, at: today + (1 + rnd(4) - back) * DAY + (7 + rnd(9)) * HOUR + rnd(2) * 30 * MIN,
      doctor: DOCTORS[rnd(DOCTORS.length)], title: TITLES[rnd(TITLES.length)], kind, noticedAt,
      patient: { id: `g${i}`, name: `${FIRST[rnd(FIRST.length)]} ${LAST[rnd(LAST.length)]}`, phones: [`3800001${String(i).padStart(5, '0')}`] },
      asked: null, callNote: null,
      mark: done ? { reason, comment: null, staffId: [1, 2, 3][rnd(3)], at: (noticedAt || now - back * DAY) + 15 * MIN } : null,
      version: done ? 1 : 0,
    };
  });
  Object.assign(list[0], { asked: 'cancel' });
  Object.assign(list[1], { callNote: 'Застудилася, передзвонить після свят' });
  Object.assign(list[2], { asked: 'reschedule' });
  list[3].patient.phones = [];
  const noted = list.find((r) => r.kind === 'cancelled' && r.mark);
  noted.mark.comment = 'Повернеться навесні';
  return list;
}

// ── Статистика: числа вигадані, але сталі для того самого дня — період можна перемикати туди й назад ──
const dayRandom = (key, salt) => {
  let seed = [...`${key}${salt}`].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 11) || 1;
  return (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
};
const STAT_DAY = 86_400_000;
const statShift = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * STAT_DAY).toISOString().slice(0, 10);
const statDays = (from, to) => {
  const out = [];
  for (let d = from; d <= to; d = statShift(d, 1)) out.push(d);
  return out;
};

// Один день: нові люди, активні, звернення, запити на запис
function statDay(key, since) {
  const rnd = dayRandom(key, 'd');
  const weekend = [0, 6].includes(new Date(`${key}T00:00:00Z`).getUTCDay());
  const events = key >= since;
  return {
    d: key,
    newUsers: 2 + rnd(weekend ? 4 : 9),
    activeUsers: events ? 14 + rnd(weekend ? 10 : 26) : 0,
    dialogs: 1 + rnd(weekend ? 3 : 7),
    bookings: events ? rnd(weekend ? 3 : 6) : 0,
  };
}

function statTotals(from, to, since) {
  const days = statDays(from, to).map((d) => statDay(d, since));
  const sum = (k) => days.reduce((a, d) => a + d[k], 0);
  const rnd = dayRandom(`${from}${to}`, 't');
  const n = days.length;
  return {
    newUsers: sum('newUsers'),
    activeUsers: Math.round(sum('activeUsers') * 0.45),
    bookings: sum('bookings'),
    coverage: 38 + rnd(140) / 10,
    selfConfirmed: 52 + rnd(160) / 10,
    noShow: 5 + rnd(50) / 10,
    csat: 86 + rnd(100) / 10,
    nps: 48 + rnd(30),
    dialogs: sum('dialogs'),
    firstResponse: 420 + rnd(900),
    orders: Math.round(n * 0.6) + rnd(4),
    revenue: (Math.round(n * 0.6) + rnd(4)) * (520 + rnd(300)),
  };
}

// Журнал подій у демо ведеться 45 днів: за довший період видно попередження, як у житті
export function buildStats(from, to, today) {
  const since = statShift(today, -45);
  const n = statDays(from, to).length;
  const prevTo = statShift(from, -1);
  const prevFrom = statShift(from, -n);
  const now = statTotals(from, to, since);
  const before = statTotals(prevFrom, prevTo, since);
  const weekly = n >= 63;
  const trend = [];
  statDays(from, to).map((d) => statDay(d, since)).forEach((d) => {
    const key = weekly ? statShift(d.d, -((new Date(`${d.d}T00:00:00Z`).getUTCDay() + 6) % 7)) : d.d;
    const last = trend[trend.length - 1];
    if (last?.d === key) ['newUsers', 'activeUsers', 'dialogs', 'bookings'].forEach((k) => { last[k] += d[k]; });
    else trend.push({ ...d, d: key });
  });
  if (weekly) trend.forEach((t) => { t.activeUsers = Math.round(t.activeUsers * 0.5); });
  const rnd = dayRandom(`${from}${to}`, 's');
  const k = (x) => Math.max(0, Math.round(x * (n / 30)));
  const sources = [
    ['Instagram — профіль', 'organic', 0.3], ['Google Maps', 'organic', 0.2], ['Реклама в Instagram', 'paid', 0.18],
    ['Рекомендація знайомих', 'recommendation', 0.12], ['QR у кріслі', 'entry', 0.08], ['Направлення лікаря', 'doctor', 0.05],
  ].map(([label, category, part]) => {
    const fresh = Math.round(now.newUsers * part);
    return { label, category, new: fresh, linked: Math.round(fresh * (0.4 + rnd(30) / 100)), booked: Math.round(fresh * (0.1 + rnd(20) / 100)) };
  });
  const counted = sources.reduce((a, s) => a + s.new, 0);
  sources.push({ label: 'Невідомо', category: 'unknown', new: Math.max(0, now.newUsers - counted), linked: rnd(3), booked: 0 });
  const menu = [['Записатися на прийом', 1], ['Мої візити', 0.8], ['Поставити запитання', 0.55], ['Наші лікарі', 0.4], ['Про клініку', 0.3],
    ['Відділ турботи', 0.22], ['Залишити відгук', 0.12], ['Корисні відео', 0.08]]
    .map(([label, part]) => ({ label, n: Math.round(now.activeUsers * 1.4 * part) + rnd(4) }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label, 'uk'));
  const bookingDoctors = [...DOCTORS, 'Консультація: допомогти обрати']
    .map((label, i) => ({ label, n: Math.round((now.bookings * [0.3, 0.22, 0.18, 0.12, 0.18][i])) }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label, 'uk'));
  const visitPatients = k(210);
  const reminded = k(160);
  const confirm = Math.round(reminded * now.selfConfirmed / 100);
  const doctors = DOCTORS.map((name, i) => {
    const answers = k(14 - i * 2) + rnd(3);
    return { name, n: answers, csat: answers ? 80 + rnd(200) / 10 : null, nps: answers ? 30 + rnd(60) : null };
  }).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'uk'));
  const answers = doctors.reduce((a, d) => a + d.n, 0);
  const parts = (total, labels) => labels.map(([label, part]) => ({ label, n: Math.round(total * part) })).filter((r) => r.n)
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label, 'uk'));
  const cancelDoctors = DOCTORS.map((name, i) => ({ name, visits: k(82 - i * 12) + rnd(6), cancelled: k(12 - i * 2) + rnd(4), moved: k(10 - i * 2) + rnd(4) }))
    .sort((a, b) => b.cancelled - a.cancelled || b.moved - a.moved || a.name.localeCompare(b.name, 'uk'));
  const totalOf = (key, list) => list.reduce((a, r) => a + r[key], 0);
  const cancelReasons = parts(totalOf('cancelled', cancelDoctors), [['Хвороба', 0.27], ['Змінилися плани', 0.22], ['Незручний час', 0.12], ['Вартість', 0.08],
    ["Не вдалося зв'язатися", 0.07], ['Обрав іншу клініку', 0.05], ['Скасувала клініка', 0.05]]);
  const movedReasons = parts(totalOf('moved', cancelDoctors), [['Незручний час', 0.2], ['Хвороба', 0.12], ['Перенесла клініка', 0.06]]);
  const cancels = {
    visits: totalOf('visits', cancelDoctors), cancelled: totalOf('cancelled', cancelDoctors), moved: totalOf('moved', cancelDoctors),
    withReason: totalOf('n', cancelReasons), movedWithReason: totalOf('n', movedReasons),
    reasons: cancelReasons, movedReasons, doctors: cancelDoctors,
  };
  const orders = now.orders;
  return {
    from, to, prevFrom, prevTo, bucket: weekly ? 'week' : 'day', eventsSince: since,
    kpis: Object.fromEntries(Object.keys(now).map((key) => [key, { value: now[key], prev: before[key] }])),
    trend,
    acquisition: { sources: sources.filter((s) => s.new > 0), blocked: k(9) + rnd(3) },
    bot: {
      menu, bookingDoctors, bookingVia: { chat: Math.round(now.bookings * 0.7), call: now.bookings - Math.round(now.bookings * 0.7) },
      visitPatients, linkedPatients: Math.round(visitPatients * now.coverage / 100),
    },
    visits: {
      reminded,
      answers: { confirm, reschedule: k(9), cancel: k(5), call_me: k(4) },
      noAnswer: Math.max(0, reminded - confirm - k(18)),
      responseHours: 1.5 + rnd(40) / 10,
      calls: { marks: k(70), visits: k(64), missed: k(11) },
      noShow: { withBot: { visits: k(80), missed: k(3) }, withoutBot: { visits: k(120), missed: k(11) } },
    },
    cancels,
    quality: { invited: k(70), completed: answers, answers, doctors },
    support: {
      dialogs: now.dialogs, newPatients: Math.round(now.dialogs * 0.35), repeat: now.dialogs - Math.round(now.dialogs * 0.35),
      firstResponseWork: now.firstResponse, firstResponseOff: 9 * 3600 + rnd(5 * 3600), late: k(6), answered: Math.round(now.dialogs * 0.95), slaMinutes: 20,
    },
    shop: {
      orders, revenue: now.revenue,
      delivery: { nova_poshta: Math.round(orders * 0.7), pickup: orders - Math.round(orders * 0.7) },
      payment: { prepayment: Math.round(orders * 0.55), at_clinic: orders - Math.round(orders * 0.55) },
      top: [['Зубна паста для чутливих зубів', 150], ['Щітка м\'яка', 120], ['Іригатор дорожній', 1900], ['Ополіскувач без спирту', 210], ['Зубна нитка', 95]]
        .map(([label, price], i) => ({ label, qty: Math.max(1, Math.round(orders * (0.9 - i * 0.15))), sum: price * Math.max(1, Math.round(orders * (0.9 - i * 0.15))) })),
    },
    team: STAFF.filter((s) => s.active).map((s, i) => ({
      name: s.name, active: true, replies: k(60 - i * 11) + rnd(5), calls: k(40 - i * 8), tasks: k(10 - i * 2), panelShare: 40 + rnd(55),
    })).sort((a, b) => (b.replies + b.calls + b.tasks) - (a.replies + a.calls + a.tasks) || a.name.localeCompare(b.name, 'uk')),
  };
}

// ── Джерела ────────────────────────────────────────────────
// Довідник як у боті (services/traffic.py DEFAULT_SOURCES) плюс кілька доданих головним. Числа вигадані.
export const DEMO_BOT = 'bright_demo_bot';
export function buildSources(today) {
  const day = (back) => statShift(today, -back);
  return [
    ['ig_bio', 'organic', 'Instagram — профіль', 0.24], ['ig_post', 'organic', 'Instagram — дописи', 0.06], ['fb', 'organic', 'Facebook', 0.02],
    ['gmaps', 'organic', 'Google Maps', 0.16], ['google', 'organic', 'Google Пошук (через сайт)', 0.08], ['site', 'organic', 'Сайт Bright', 0.07],
    ['ig_direct', 'entry', 'Instagram Direct', 0.09], ['qr', 'entry', 'QR у клініці', 0.2], ['base', 'entry', 'Запрошення активної бази', 0.12],
    ['reception', 'entry', 'Посилання від відділу турботи', 0.05], ['invite', 'entry', "Персональне запрошення (прив'язка картки)", 0.3],
    ['recommendation', 'recommendation', 'Рекомендація', 0.1], ['doctor', 'doctor', 'Направлення лікаря', 0.04],
    ['ad31', 'paid', 'Реклама в Instagram — грудень', 0.14, 4, 12], ['dr32', 'doctor', 'Візитка д-ра Вигаданого', 0.02, 4, 20],
    ['pt33', 'partner', 'Фітнес-клуб «Приклад»', 0, 1, 40, false],
  ].map(([code, category, label, part, by = null, back = 200, active = true], i) => ({
    id: i + 1, code, category, label, part, active, system: code === 'invite',
    createdAt: day(back), createdBy: by ? STAFF.find((s) => s.id === by).name : null,
  }));
}

// Числа за days днів (0 — увесь час): від частки джерела й довжини періоду
export function sourceNumbers(source, days) {
  const scale = days === 0 ? 7 : days / 30;
  const rnd = dayRandom(`${source.code}${days}`, 'src');
  const fresh = source.category === 'entry' || !source.active ? 0 : Math.round(source.part * 140 * scale);
  return {
    new: fresh,
    linked: Math.round(fresh * (0.35 + rnd(30) / 100)),
    booked: Math.round(fresh * (0.08 + rnd(15) / 100)),
    entries: source.active ? Math.round(source.part * 170 * scale) + rnd(3) : 0,
  };
}

// ── Пацієнти ───────────────────────────────────────────────
// Вигадані картки, люди з Telegram без картки й запити на прив'язку. Номери — +380 00 …: таких операторів немає.
const SURNAMES = ['Іваненко', 'Петренко', 'Сидоренко', 'Коваленко', 'Бондаренко', 'Ткаченко', 'Кравченко', 'Олійник', 'Шевчук', 'Поліщук',
  'Мельник', 'Савченко', 'Руденко', 'Марченко', 'Лисенко', 'Мороз', 'Гончар', 'Левченко', 'Яковенко', 'Захарченко'];
const GIVEN = ['Марія', 'Олег', 'Ліна', 'Тарас', 'Ірина', 'Андрій', 'Софія', 'Богдан', 'Оксана', 'Дмитро', 'Наталія', 'Максим'];
export const DEMO_TAGS = [{ id: 1, name: 'Дитина' }, { id: 2, name: 'З анестезією' }, { id: 3, name: 'Боїться лікування' }];

const demoPhone = (n) => `+380 00 000 ${String(10 + (n % 90)).padStart(2, '0')} ${String(n % 100).padStart(2, '0')}`;

// Доступ до кабінету: хтось заходив, хтось ні; картку n = 7 команда закрила
const demoCabinet = (n, now) => ({
  chat: n, allowed: true, care: { at: n === 1 || n === 4 ? now - 6 * DAY : null, refusal: n === 5 ? 'teen' : n === 7 ? 'clinic' : null }, seenAt: n % 4 ? now - n * 5 * HOUR : null, devices: n % 4 ? 1 + (n % 2) : 0,
  ...(n === 7 ? { reason: 'clinic', closedAt: now - 2 * DAY, closedBy: 'Ганна Тестова' } : { reason: null, closedAt: null, closedBy: null }),
});

export function buildPatients(now) {
  const list = [];
  for (let n = 1; n <= 34; n += 1) {
    const last = SURNAMES[(n * 7) % SURNAMES.length];
    const first = GIVEN[(n * 5) % GIVEN.length];
    const linked = n % 3 !== 0;
    list.push({
      id: `p${n}`, kind: 'card', name: `${last} ${first}`, code: `B-${1000 + n}`,
      phones: n % 4 === 0 ? [demoPhone(n), demoPhone(n + 50)] : [demoPhone(n)],
      birthday: `${1960 + (n * 3) % 55}-${String(1 + (n % 12)).padStart(2, '0')}-${String(1 + (n * 7) % 28).padStart(2, '0')}`,
      missing: n === 34,
      chats: linked ? [{ tgId: 7000 + n, name: first, username: n % 2 ? `demo_${n}` : null, relation: n === 5 ? 'guardian' : 'self', blocked: n === 8, dialogId: null, cabinet: demoCabinet(n, now) }] : [],
      consents: { service: linked, marketing: linked && n % 2 === 0 },
      tags: n % 6 === 0 ? [DEMO_TAGS[0]] : n % 7 === 0 ? [DEMO_TAGS[1]] : [],
      preferred: n % 5 === 0 ? { channel: 'call', time: 'будні після 18:00' } : { channel: null, time: null },
      notes: n === 1 ? [{ id: 1, text: 'Просила дзвонити лише після обіду.', at: now - 3 * DAY, author: 'Ганна Тестова', authorId: 2 }] : [],
      // Як із сервера: попереду — від найближчого, далі минулі — від останнього
      visits: [
        { id: `v${n}a`, at: now + ((n % 9) + 1) * DAY, ahead: true, doctor: 'Прикладний Олексій Іванович', status: 'PLANNED', statusLabel: 'Заплановано', missing: false, reminder: n % 2 ? 'confirm' : null },
        ...(n % 4 === 1 ? [{ id: `v${n}c`, at: now + (140 + n) * DAY, ahead: true, doctor: 'Тестова Ірина Петрівна', status: 'PLANNED', statusLabel: 'Заплановано', missing: false, reminder: null }] : []),
        { id: `v${n}b`, at: now - ((n % 20) + 5) * DAY, ahead: false, doctor: 'Тестова Ірина Петрівна', status: 'VISITED', statusLabel: 'Завершено', missing: false, reminder: 'sent', survey: n % 5 === 0 ? 'done' : n % 7 === 0 ? 'failed' : null },
      ],
    });
  }
  // Дитина, яку ведуть двоє: доступ до кабінету в кожного свій
  list[9] = { ...list[9], birthday: '2016-04-11', chats: [
    { ...list[9].chats[0], name: 'Вигадана мама', relation: 'guardian' },
    { tgId: 7110, name: 'Вигаданий тато', username: null, relation: 'guardian', blocked: false, dialogId: null, cabinet: { ...demoCabinet(110, now), seenAt: null, devices: 0 } },
  ] };
  // Ліна й Тарас Сидоренки — мати й син з одним номером: для запиту з двома картками
  list.push(
    { ...list[1], id: 'p40', name: 'Сидоренко Ліна', code: 'B-1040', phones: ['+380 00 000 77 77'], chats: [], consents: { service: false, marketing: false }, tags: [], notes: [] },
    { ...list[1], id: 'p41', name: 'Сидоренко Тарас', code: 'B-1041', phones: ['+380 00 000 77 77'], birthday: '2015-03-09', chats: [], consents: { service: false, marketing: false }, tags: [DEMO_TAGS[0]], notes: [] },
  );
  return list;
}

export const buildTgOnly = () => [
  { id: 't9001', kind: 'tg', name: 'Ліна', username: '@lina_demo', phones: ['+380 00 000 77 77'], canWrite: true, openRequest: 2 },
  { id: 't9002', kind: 'tg', name: 'Олег Новенький', username: null, phones: ['+380 00 000 66 66'], canWrite: true, openRequest: 1 },
  { id: 't9003', kind: 'tg', name: 'Вікторина', username: '@vika_demo', phones: [], canWrite: false, openRequest: null },
];

export const buildLinkRequests = (now) => [
  { id: 1, tgId: 9002, name: 'Олег Новенький', username: null, phone: '+380 00 000 66 66', createdAt: now - 40 * MIN, candidates: ['p3'] },
  { id: 2, tgId: 9001, name: 'Ліна', username: '@lina_demo', phone: '+380 00 000 77 77', createdAt: now - 3 * HOUR, candidates: ['p40', 'p41'] },
  { id: 3, tgId: 9004, name: 'Невідомий Гість', username: '@guest_demo', phone: '+380 00 000 55 55', createdAt: now - DAY, candidates: [] },
];

// ── Анкети ─────────────────────────────────────────────────
// Вигадані оцінки після візиту до карток p1–p34 і загальні відгуки. Коментарі — узагальнені, без клінічних подробиць.
const PRAISE = ['Усе пояснили, не боляче', 'Дуже уважний лікар', 'Швидко й акуратно', null, null, null];
const COMPLAINTS = ['Довго чекала в коридорі', 'Не попередили про ціну заздалегідь', 'Незручно записатися на вечір'];

export function buildSurveys(now) {
  let seed = 4242;
  const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const list = [];
  for (let i = 1; i <= 46; i += 1) {
    const visitAt = now - (Math.floor(i * 2.1) * DAY + (2 + rnd(6)) * HOUR);
    const low = i % 7 === 3;
    const csat = low ? 1 + rnd(3) : 4 + (rnd(4) ? 1 : 0);
    const nps = low ? rnd(7) : 7 + rnd(4);
    const done = i % 9 !== 5; // кожна дев'ята — надіслана, але без відповіді
    list.push({
      id: 100 + i, visitAt, answeredAt: done ? visitAt + 2 * HOUR + (5 + rnd(50)) * MIN : null, invited: true,
      doctor: DOCTORS[i % DOCTORS.length], patientId: `p${(i % 34) + 1}`,
      csat: done ? csat : null, nps: done ? nps : null,
      csatComment: done ? (low ? COMPLAINTS[i % COMPLAINTS.length] : PRAISE[rnd(PRAISE.length)]) : null,
      npsComment: done && low && i % 2 ? 'Поки не впевнена, що порекомендую' : null,
      dialogId: i % 3 === 0 ? 70 + (i % 5) + 1 : null,
    });
  }
  return list;
}

export const buildFeedback = (now) => [
  { id: 6, at: now - 2 * HOUR, text: 'Дякую команді за турботу й нагадування в боті — дуже зручно!', name: 'Марія', username: '@demo_1', patients: ['p1'], dialogId: 71 },
  { id: 5, at: now - DAY - 3 * HOUR, text: 'Хотілося б записуватися онлайн на вечірній час.', name: 'Олег', username: null, patients: ['p6'], dialogId: null },
  { id: 4, at: now - 4 * DAY, text: 'Приємна адміністраторка, усе підказала телефоном.', name: 'Тарас', username: '@demo_4', patients: [], dialogId: null },
  { id: 3, at: now - 9 * DAY, text: 'Записала сина й себе — зручно, що обидві картки в одному боті.', name: 'Ліна', username: '@lina_demo', patients: ['p40', 'p41'], dialogId: null },
  { id: 2, at: now - 20 * DAY, text: 'Було б добре бачити ціни на послуги в боті.', name: 'Андрій', username: null, patients: ['p12'], dialogId: 74 },
  { id: 1, at: now - 41 * DAY, text: 'Дякую!', name: 'Софія', username: null, patients: [], dialogId: null },
];

// ── Журнал доступу ─────────────────────────────────────────
// Вигадані сеанси й події працівників з STAFF. Пацієнти — картки p1–p34.
export function buildAudit(now) {
  const sessions = [
    { id: 11, staffId: 1, device: 'Chrome · Windows', createdAt: now - 3 * HOUR, lastSeenAt: now - 2 * MIN, expiresAt: now + 9 * HOUR },
    { id: 12, staffId: 2, device: 'Safari · iPhone', createdAt: now - 7 * HOUR, lastSeenAt: now - 40 * MIN, expiresAt: now + 5 * HOUR },
    { id: 13, staffId: 4, device: 'Edge · Windows', createdAt: now - 26 * HOUR + 15 * HOUR, lastSeenAt: now - 5 * HOUR, expiresAt: now + HOUR },
  ];
  const rows = [];
  let id = 500;
  const add = (ago, staffId, event, extra = {}) => rows.push({ id: (id += 1), at: now - ago, staffId, event, ...extra });
  add(2 * MIN, 1, 'patient', { action: 'open', patientId: 'p5' });
  add(4 * MIN, 1, 'patient', { action: 'note', patientId: 'p5' });
  add(6 * MIN, 1, 'view', { section: 'patients' });
  add(25 * MIN, 4, 'settings.tester', { on: true, via: 'panel', patientId: 'p8' });
  add(30 * MIN, 2, 'patient', { action: 'link', patientId: 'p3', request: 7 });
  add(32 * MIN, 2, 'view', { section: 'patients' });
  add(41 * MIN, 2, 'patient', { action: 'open', tgOnly: true });
  add(2 * HOUR, 1, 'view', { section: 'calls' });
  add(3 * HOUR, 1, 'login', { device: 'Chrome · Windows' });
  add(5 * HOUR, 4, 'view', { section: 'stats' });
  add(5 * HOUR + 10 * MIN, 4, 'revoke', { target: 'Роман Колишній' });
  add(6 * HOUR, 2, 'patient', { action: 'reject', request: 6 });
  add(7 * HOUR, 2, 'login', { device: 'Safari · iPhone' });
  add(11 * HOUR, 4, 'login', { device: 'Edge · Windows' });
  add(DAY + 2 * HOUR, 3, 'patient', { action: 'tag', patientId: 'p12' });
  add(DAY + 3 * HOUR, 3, 'patient', { action: 'open', patientId: 'p12' });
  add(DAY + 4 * HOUR, 3, 'logout');
  add(DAY + 9 * HOUR, 3, 'login', { device: 'Firefox · Linux' });
  add(2 * DAY, 4, 'settings.change', { key: 'auto_reminders_enabled', on: true, via: 'bot' });
  add(3 * DAY, 5, 'patient', { action: 'open', patientId: 'p20' });
  add(3 * DAY + HOUR, 5, 'login', { device: 'Chrome · Android' });
  add(12 * DAY, 1, 'patient', { action: 'invite', patientId: 'p9' });
  add(40 * DAY, 2, 'patient', { action: 'contact', patientId: 'p30' });
  return { sessions, rows };
}

// ── Налаштування ───────────────────────────────────────────
// Тестовий режим живе в стані демо (testMode): його ж показує смуга вгорі. testers — чати, id — як у чатах карток
export const buildSettings = (now) => ({
  flags: {
    auto_reminders_enabled: { on: true, changedAt: now - 2 * DAY, changedBy: 'Олена Шаблонна' },
    surveys_enabled: { on: true, changedAt: now - 9 * DAY, changedBy: 'Олена Шаблонна' },
    cliniccards_write_enabled: { on: false, changedAt: null, changedBy: null },
    phone_autoconfirm_single: { on: false, changedAt: null, changedBy: null },
    cabinet_public: { on: false, changedAt: null, changedBy: null },
  },
  testModeChange: { changedAt: now - 20 * DAY, changedBy: 'Олена Шаблонна' },
  testers: [
    { tgId: 7001, source: 'bot' }, { tgId: 7008, source: 'bot' }, { tgId: 9001, source: 'bot' },
    { tgId: 9100, source: 'render', name: 'Олена', username: '@olena_demo', staff: true },
    { tgId: 9101, source: 'bot', name: null },
  ],
});

// ── Тексти бота ────────────────────────────────────────────
// Частина справжніх текстів бота (tg/texts.py) — вони й так публічні. Приклади підстановок — вигадані.
const P = {
  date: 'дата', time: 'час', doctor: 'лікар', when: 'коли відповімо', name: "ім'я з картки",
};
const TEXTS = [
  ['GREETING', 'start', 'Привітання після Start', 'html', 'Привіт! Це Bright Dentistry 🩷🦷 Тут можна записатися на прийом, переглянути свої візити, написати нам або залишити відгук після прийому'],
  ['BOT_DESCRIPTION', 'start', 'Опис бота до натискання Start', 'plain', 'Bright Bot — помічник стоматологічної клініки Bright Dentistry 🩷🦷\n\nТут можна:\n• записатися на прийом чи консультацію;\n• написати відділу турботи та отримати відповідь у цьому чаті;\n• переглянути свої візити й підтвердити прийом;\n• залишити відгук після візиту;\n• познайомитися з нашими лікарями.\n\nНатисніть «Почати» (Start) 👇'],
  ['BOT_SHORT_DESCRIPTION', 'start', 'Короткий опис (профіль бота)', 'plain', "Bright Dentistry 🩷🦷 Запис, візити, нагадування й зв'язок з відділом турботи"],
  ['MENU_TITLE', 'menu', 'Заголовок головного меню', 'html', '🏠 <b>Головне меню</b>\nОберіть, що вас цікавить 👇'],
  ['BTN_BOOK', 'menu', 'Кнопка «Записатися на прийом»', 'button', '🗓 Записатися на прийом'],
  ['BTN_VISITS', 'menu', 'Кнопка «Мої візити»', 'button', '📅 Мої візити'],
  ['BTN_CARE', 'menu', 'Кнопка «Відділ турботи»', 'button', '🩷 Відділ турботи Bright'],
  ['BTN_PRICES', 'menu', 'Кнопка «Ціни на послуги»', 'button', '💳 Ціни на послуги'],
  ['BTN_DOCTORS', 'menu', 'Кнопка «Наші лікарі»', 'button', '🦷 Наші лікарі'],
  ['BTN_BACK', 'menu', 'Кнопка «Назад»', 'button', '↩️ Назад'],
  ['BOOK_INTRO', 'book', 'Перший екран запису', 'html', '🗓 <b>Запис на прийом</b>\n\nОберіть лікаря або запишіться на консультацію — <i>допоможемо обрати лікаря</i>.'],
  ['BTN_BOOK_DOCTOR', 'book', 'Кнопка «Обрати лікаря»', 'button', '👩‍⚕️ Обрати лікаря'],
  ['BOOK_CONTACT_ASK', 'book', 'Питання «Як зручніше продовжити?»', 'html', 'Як вам зручніше продовжити спілкування?'],
  ['BOOK_PHONE_ASK', 'book', 'Прохання залишити номер', 'html', 'Залиште, будь ласка, номер, на який вам зателефонувати: натисніть «📱 Поділитися номером» або напишіть його повідомленням.'],
  ['BOOK_CONSULT_SENT', 'book', 'Подяка: запит на консультацію', 'html', 'Дякуємо, отримали ваш запит 💗 Найближчим часом відділ турботи Bright зв’яжеться з вами. Допоможемо обрати лікаря й запропонуємо найближчий зручний час.'],
  ['CARE_INTRO', 'care', 'Екран «Відділ турботи»', 'html', '🩷 <b>Відділ турботи Bright</b>\n\nОберіть, будь ласка, що вас цікавить 👇'],
  ['SUPPORT_RECEIVED', 'care', 'Підтвердження: повідомлення отримано', 'html', 'Дякуємо! Ваше повідомлення отримав відділ турботи Bright 🩷 Відповімо тут, у цьому чаті.'],
  ['SUPPORT_OFFHOURS', 'care', 'Неробочий час', 'html', 'Зараз клініка не працює. Відповімо {when}.', ['when']],
  ['FEEDBACK_THANKS', 'care', 'Подяка за відгук', 'html', 'Дякуємо за відгук! 🩷 Ми обовʼязково його прочитаємо.'],
  ['LINK_CONFIRMED', 'profile', 'Профіль підключено', 'html', '✅ Профіль підключено: <b>{name}</b>.\nТепер у «📅 Мої візити» видно ваші записи, а сюди надходитимуть нагадування про прийом.', ['name']],
  ['BTN_SHARE_PHONE', 'profile', 'Кнопка «Поділитися номером»', 'button', '📱 Поділитися номером'],
  ['VISITS_EMPTY', 'profile', '«Мої візити»: візитів немає', 'html', '📅 Найближчих візитів не знайдено. Щоб записатися, натисніть «🗓 Записатися на прийом» 🩷'],
  ['REMINDER', 'reminder', 'Текст нагадування', 'html', '🩷🦷 <b>Нагадуємо про ваш візит до Bright Dentistry</b>\n\n📅 {date}\n🕐 {time}\n👩‍⚕️ {doctor}\n\nБудь ласка, підтвердіть візит:', ['date', 'time', 'doctor']],
  ['RM_CONFIRM', 'reminder', 'Кнопка «Підтверджую»', 'button', '✅ Підтверджую'],
  ['RM_RESCHEDULE', 'reminder', 'Кнопка «Потрібно перенести»', 'button', '🔁 Потрібно перенести'],
  ['RM_THANKS_CONFIRM', 'reminder', 'Подяка за підтвердження', 'html', 'Дякуємо, що підтвердили візит! 🩷 Чекаємо на вас {date} о {time}.', ['date', 'time']],
  ['RM_STALE', 'reminder', 'Запис змінився, кнопки неактивні', 'html', 'Цей запис уже змінився, тому кнопки неактивні. Якщо потрібна допомога — напишіть у відділ турботи Bright 🩷'],
  ['SURVEY_INVITE', 'survey', 'Запрошення пройти анкету', 'html', 'Дякуємо, що завітали до Bright Dentistry 🩷\n\nБудь ласка, оцініть ваш візит {date} — це займе хвилину.', ['date']],
  ['BTN_SURVEY', 'survey', 'Кнопка «Оцінити прийом»', 'button', '⭐ Оцінити прийом'],
  ['SURVEY_THANKS', 'survey', 'Подяка після анкети', 'html', 'Дякуємо за ваші відповіді! 🩷 Вони допомагають нам ставати кращими.'],
  ['DOCTORS_TITLE', 'other', 'Заголовок «Наші лікарі»', 'html', '🦷 <b>Наші лікарі</b>\nОберіть лікаря, щоб побачити спеціальність і записатися.'],
  ['VIDEOS_SOON', 'other', '«Корисні відео» (поки вимкнено)', 'html', "🎥 Розділ «Корисні відео» готується. Скоро тут з'являться відео про гігієну й догляд 🩷"],
];
// Два тексти вже змінено в демо: видно, хто і коли
const CHANGED = {
  SUPPORT_RECEIVED: ['Дякуємо! Ваше повідомлення вже у відділі турботи Bright 🩷 Відповімо <b>тут, у цьому чаті</b>.', 4, 2],
  BTN_CARE: ['🩷 Відділ турботи', 2, 9],
};

export function buildTexts(now) {
  const limit = (key, kind) => ({ BOT_DESCRIPTION: 512, BOT_SHORT_DESCRIPTION: 120 }[key] || (kind === 'button' ? 40 : 3500));
  return {
    groups: ['start', 'menu', 'book', 'care', 'profile', 'reminder', 'survey', 'other'],
    sample: { date: '15 грудня, понеділок', time: '10:00', doctor: 'Тестова Ірина Петрівна', when: 'завтра о 09:00', name: 'Марія Вигадана' },
    texts: TEXTS.map(([key, group, label, kind, standard, vars = []]) => {
      const [value, staffId, daysAgo] = CHANGED[key] || [standard];
      return {
        key, group, label, kind, limit: limit(key, kind), placeholders: vars.map((name) => ({ name, label: P[name] })),
        value, standard, changed: value !== standard,
        changedAt: staffId ? now - daysAgo * DAY - 3 * HOUR : null, changedBy: staffId ? STAFF.find((s) => s.id === staffId).name : null,
      };
    }),
  };
}

// ── Замовлення магазину ────────────────────────────────────
// Вигадані покупці й телефони +380 00 000 00 XX. Товари — узагальнені назви, ціни в копійках.
const GOODS = [
  ['P-01', 'Зубна паста дитяча, 50 мл', 18900], ['P-02', 'Зубна паста для чутливих зубів, 75 мл', 24500],
  ['B-01', "Щітка м'яка, дитяча", 14500], ['B-02', 'Щітка середньої жорсткості', 16900],
  ['F-01', 'Нитка зубна, 50 м', 9600], ['R-01', 'Ополіскувач без спирту, 500 мл', 31950],
  ['I-01', 'Іригатор портативний', 52000], ['G-01', 'Гель для ремінералізації, 40 мл', 42900],
];
const BUYERS = [
  ['Марія', 'Вигадана', 'Київ'], ['Олег', 'Зразковий', 'Львів'], ['Наталія', 'Довгопрізвищна-Вигаданська', 'Харків'],
  ['Петро', 'Тестовий', 'Київ'], ['Леся', 'Ескізна', 'Одеса'], ['Андрій', 'Макетний', 'Дніпро'], ['Ірина', 'Прикладна', 'Київ'],
];
const NOTES = ['', '', 'Подзвоніть, будь ласка, перед відправкою.', '', 'Заберу після прийому в четвер.', ''];

export function buildOrders(now) {
  return Array.from({ length: 26 }, (_, k) => {
    const [first, last, city] = BUYERS[k % BUYERS.length];
    const pickup = k % 3 === 1;
    const lines = GOODS.filter((_, g) => (k + g) % 4 === 0 || g === k % GOODS.length).slice(0, 1 + (k % 4))
      .map(([code, title, price], g) => ({ code, title, price, quantity: 1 + ((k + g) % 2) }));
    const at = now - k * 1.6 * DAY - (k % 5) * HOUR;
    const telegram = k === 0 ? 'retrying' : k === 9 ? 'failed' : 'sent';
    return {
      id: 500 + 26 - k, number: `BD-${104_820 + 26 - k}`, at, name: `${first} ${last}`, phone: `+380 00 000 00 ${String(k + 1).padStart(2, '0')}`,
      total: lines.reduce((s, l) => s + l.price * l.quantity, 0), delivery: pickup ? 'pickup' : 'nova_poshta',
      payment: pickup && k % 2 ? 'at_clinic' : 'prepayment', city: pickup ? '' : city, warehouse: pickup ? '' : `Відділення № ${(k * 7) % 40 + 1}`,
      items: lines.reduce((s, l) => s + l.quantity, 0), telegram, notes: NOTES[k % NOTES.length],
      notifiedAt: telegram === 'sent' ? at + 20_000 : null, attempts: telegram === 'sent' ? 1 : telegram === 'retrying' ? 2 : 40, lines,
    };
  });
}
