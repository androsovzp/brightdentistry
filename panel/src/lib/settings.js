// «Налаштування»: перемикачі бота й тестувальники. Значення спільні з ботом (backend/app/services/app_settings.py).
// Тут — слова: що змінюється, кому тепер писатиме бот і про що перепитати. Лише для головного адміністратора.
import { plural } from './plural.js';

export const TEST_MODE = 'patient_send_restricted';
const MAILINGS = ['auto_reminders_enabled', 'surveys_enabled'];

export const LABEL = {
  [TEST_MODE]: 'Тестовий режим',
  auto_reminders_enabled: 'Автоматичні нагадування',
  surveys_enabled: 'Анкети після прийому',
  cliniccards_write_enabled: 'Статус «Підтверджено» в ClinicCards',
  phone_autoconfirm_single: 'Підключення картки без перевірки',
  cabinet_public: 'Кабінет пацієнта для всіх',
};

const cards = (n) => plural(n, 'картка', 'картки', 'карток');
const visits = (n) => plural(n, 'візит', 'візити', 'візитів');
const people = (n) => plural(n, 'людина', 'людини', 'людей');

export const isMailing = (key) => MAILINGS.includes(key);

// Що робить перемикач — завжди те саме, незалежно від стану
export function about(key, data) {
  return {
    auto_reminders_enabled: `Бот сам надсилає нагадування за ${data.leadHours} год до візиту, щодня з ${data.sendFrom} до ${data.sendTo}. Пацієнт натискає «Підтверджую» або «Потрібно перенести».`,
    surveys_enabled: 'У день прийому бот просить оцінити візит, а якщо його закрили в ClinicCards пізно, — наступного ранку. Відповіді — у розділі «Анкети».',
    cliniccards_write_enabled: 'Коли пацієнт натискає «Підтверджую», бот ставить візиту статус «Підтверджено» в ClinicCards. Порожній коментар візиту заповнює словами «Bright Bot», наявний не змінює.',
    phone_autoconfirm_single: 'Якщо за номером телефону знайдено рівно одну картку, бот підключає її одразу. Інакше запит чекає адміністратора в розділі «Пацієнти».',
    cabinet_public: 'Кнопка «Мій кабінет» у боті: майбутні й минулі візити, лише перегляд.',
  }[key] || '';
}

// Що це означає просто зараз: хто отримує повідомлення або що робить бот
export function effect(key, on, data) {
  const test = data.testMode.on;
  if (isMailing(key)) {
    if (!on) return 'Зараз ніхто не отримує, навіть тестувальники.';
    if (!test) return `Отримують усі, хто підключив картку: ${cards(data.linked)}.`;
    // Тестувальник без картки в списку є, але візитів за ним немає — писати нема про що
    const n = data.testers.filter((t) => t.patients.length && !t.blocked).length;
    return n ? `Отримують лише тестувальники з підключеною карткою: ${people(n)}.`
      : 'Зараз ніхто не отримує: діє тестовий режим, а серед тестувальників немає людини з підключеною карткою.';
  }
  return {
    cliniccards_write_enabled: on ? 'Бот змінює статус візиту в ClinicCards.' : 'Бот нічого не змінює в ClinicCards: підтвердження видно лише тут і в боті.',
    phone_autoconfirm_single: on ? 'Картку підключає бот, якщо збіг один.' : 'Кожну картку підключає адміністратор.',
    cabinet_public: on ? 'Кабінет відкрито всім, хто користується ботом.' : 'Кабінет бачать лише працівники й тестувальники.',
  }[key] || '';
}

// Над списком тестувальників: чи діє він зараз. Вимкнені нагадування й анкети не отримує ніхто, і тестувальники теж
export function testersNote(data) {
  if (!data.testMode.on) return 'Бот відкрито для всіх, тож зараз список не діє. Він знадобиться, якщо повернути тестовий режим.';
  return data.flags.some((f) => isMailing(f.key) && f.on)
    ? 'Нагадування й анкети, які ввімкнено вище, отримують лише ці люди.'
    : 'Нагадування й анкети вимкнено, тож зараз їх не отримують і ці люди. Після ввімкнення отримуватимуть лише вони.';
}

// Скільки нагадувань піде, щойно зміна набуде чинності
const dueSoon = (n) => (n ? ` Час надіслати нагадування вже настав: ${visits(n)}. Бот зробить це протягом кількох хвилин у робочі години.` : '');

// Вікно «Точно?». null — зміну робимо без питань. Чи питати, вирішує сервер (confirm), слова — тут
export function question(key, on, data) {
  const flag = key === TEST_MODE ? data.testMode : data.flags.find((f) => f.key === key);
  if (!flag?.confirm) return null;
  const remindersOn = data.flags.find((f) => f.key === 'auto_reminders_enabled')?.on;
  if (key === TEST_MODE) {
    return {
      title: 'Відкрити бот для всіх?', action: 'Відкрити для всіх',
      text: `Нагадування й анкети отримуватимуть усі пацієнти, які підключили картку (зараз — ${cards(data.linked)}), а не лише тестувальники.${remindersOn ? dueSoon(data.due.everyone) : ''}`,
    };
  }
  const text = {
    auto_reminders_enabled: `Бот відкрито для всіх, тож нагадування отримають усі, хто підключив картку: ${cards(data.linked)}.${dueSoon(data.due.everyone)}`,
    surveys_enabled: `Бот відкрито для всіх, тож анкети отримають усі, хто підключив картку: ${cards(data.linked)}.`,
    cliniccards_write_enabled: 'Бот почне змінювати справжній розклад: ставити статус «Підтверджено», коли пацієнт натисне «Підтверджую». Якщо коментар візиту порожній, бот впише «Bright Bot».',
    phone_autoconfirm_single: 'Бот підключатиме картку без перевірки адміністратором. Якщо номер у картці помилковий, стороння людина побачить чужі візити.',
    cabinet_public: 'Кнопку «Мій кабінет» побачать усі, хто користується ботом, і зможуть увійти.',
  }[key];
  return { title: `Увімкнути «${LABEL[key]}»?`, action: 'Увімкнути', text };
}

// Після вмикання нагадувань у тестовому режимі: одразу видно, чи є кому їх отримати
export function done(key, on, data) {
  if (key === TEST_MODE) return on ? 'Тестовий режим увімкнено' : 'Бот відкрито для всіх';
  const base = `${LABEL[key]}: ${on ? 'увімкнено' : 'вимкнено'}`;
  return key === 'auto_reminders_enabled' && on && data.testMode.on && data.due.testers
    ? `${base}. Найближчим часом піде: ${visits(data.due.testers)}` : base;
}

// Рядок у картці пацієнта: чому автоматичне нагадування не прийде
export const REMINDER_REASON = {
  auto_off: 'автоматичні нагадування вимкнено для всіх',
  not_linked: 'картку не підключено до бота',
  not_tester: 'діє тестовий режим, а цієї людини немає серед тестувальників',
  no_consent: 'немає згоди на сервісні повідомлення',
  blocked: 'людина заблокувала бота',
};
export const reminderReasons = (card) => (card.reminders || []).map((r) => REMINDER_REASON[r] || r);

// Кнопка в картці: null — нема чого пропонувати (не тестовий режим, немає чату, не головний)
export function testerAction(card, { role, testMode }) {
  if (role !== 'head' || !testMode || !card.chats.length) return null;
  if (card.tester === 'render') return null;
  return card.tester === 'bot' ? { on: false, label: 'Прибрати з тесту' } : { on: true, label: 'Додати в тест' };
}
export const TESTER_NOTE = {
  bot: 'У тесті: бот пише цій людині й у тестовому режимі.',
  render: 'У тесті. Людину додано на сервері (Render), тут прибрати не можна.',
  some: 'У тесті лише частина чатів цієї картки.',
};
