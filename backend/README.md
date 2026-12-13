# Bright Backend

Бекенд Bright Dentistry: один сервіс на Render з однією базою Postgres. Сайт-магазин лишається на Vercel.
- **Зараз:** Telegram-бот для пацієнтів і рецепції.
- **Далі:** HTTP API для сайту (заявки з лендингів, замовлення, події для аналітики). Воно житиме в цьому ж сервісі й працюватиме з тими ж даними.

Telegram-бот вміє:
- чат із підтримкою;
- нагадування про візит з 4 кнопками;
- черга дзвінків;
- анкета після прийому (CSAT/NPS);
- прив'язка картки ClinicCards;
- каталог лікарів.

ТЗ — окремий документ замовника (`tgbot-task.md`), у репозиторій не входить.

**Стек:** Python 3.13, FastAPI, aiogram 3, APScheduler, SQLAlchemy 2 (async) + Alembic. На Render працює з Postgres, локально й у тестах — із SQLite.

## Як влаштовано

```
app/
  main.py              FastAPI: GET /health, POST /tg/webhook (перевіряє секретний заголовок)
  config.py            усі змінні оточення та прапорці пілоту
  db/                  моделі, сесії, idempotent-вставки
  services/            бізнес-логіка без Telegram — її використовуватимуть і бот, і API для сайту, і веб-адмінка
    cliniccards/       клієнт API (лише GET), демо-режим
  tg/                  роутери, клавіатури, тексти (усі українські рядки — у tg/texts.py)
  jobs/scheduler.py    синхронізація, нагадування, дедлайни, анкети (Europe/Kyiv)
  (api/)               HTTP API для сайту — з'явиться разом із першою потребою (заявки з лендингу)
  data/                doctors.yaml, clinic.yaml — каталог лікарів і контакти
migrations/            Alembic
tests/                 pytest
```

**Дані — два шари:**
- **Дзеркало ClinicCards** (`cc_patients`, `cc_visits`, `cc_staff`). Його пише тільки синхронізація, бот ці поля не редагує. Медичних полів у дзеркалі немає.
- **Власні дані бота** з ключами `patient_id` / `visit_id` / `tg_user_id`: прив'язки, діалоги, нагадування, анкети, нотатки рецепції, теги, згоди. Синхронізація їх не чіпає.

Пацієнт, якого API більше не повертає, отримує позначку `missing_since`: дані лишаються, але бот йому не пише.

**Джерела трафіку.** Мічене посилання на бота має вигляд `https://t.me/<bot>?start=s_<code>`. Посилання створює головний адміністратор: «Адмінка → 📈 Джерела трафіку». Кожен `/start` записується в `bot_entries`. Джерело залучення користувача (`tg_users.source_id`) — перше відоме з мітки. Пізніші мітки його не перезаписують. Категорія «Лише спосіб входу» (QR у клініці, запрошення бази, рецепція, Instagram Direct) фіксує вхід, але джерело не змінює. Старт без мітки дає «Невідомо», а не «Прямий перехід». Адміністратор може уточнити джерело з діалогу («🧭 Уточнити джерело»), і ручний вибір має пріоритет. Початковий довідник задано в `services/traffic.py`: при старті бот додає відсутні записи й не змінює наявні.

**Сайт → бекенд.** Сайт звертатиметься до бекенду зі своїх серверних функцій (`pages/api/*`) зі спільним секретом, а не з браузера. Так ключ ніде не видно і не потрібен CORS.

**Захист від дублів.** Кожне надсилання працює за схемою «вставити унікальний рядок → надіслати». Тому подвійне натискання, повтор апдейту від Telegram або два інстанси під час деплою не дублюють повідомлень.

## Локальний запуск

Для локального запуску потрібен **окремий тестовий бот**. Режим polling знімає webhook, тож бойовий токен локально зупинить бота на Render.

```bash
cd backend
python -m venv .venv
.venv/Scripts/pip install -r requirements-dev.txt     # Windows; на macOS/Linux: .venv/bin/pip
cp .env.example .env.local                            # заповнити BRIGHT_BOT_TOKEN тестового бота і свій ID
.venv/Scripts/python -m uvicorn app.main:app --port 8000
```

- Локально таблиці SQLite створюються автоматично.
- `CLINICCARDS_MODE=demo` дає вигаданого пацієнта й два візити. Щоб прив'язати демо-картку, поділіться будь-яким номером у «👤 Мій профіль» і підтвердіть запит як адмін.
- `CLINICCARDS_API_KEY` бот бере з кореневого `../.env.local`. З `CLINICCARDS_MODE=live` бот читає справжній API. Змінювати він може лише статус візиту (`PUT /visits`), і лише з `CLINICCARDS_WRITE_ENABLED=true`. Решту полів візиту бот бере зі свіжого GET і надсилає без змін.

## Тести

```bash
cd backend
.venv/Scripts/python -m pytest -q        # SQLite
.venv/Scripts/python -m ruff check app tests
```

Ті самі тести можна прогнати на Postgres: `TEST_DATABASE_URL=postgresql://user:pass@host:port/db`. Увага: схему цієї БД тести перестворюють. `tests/test_migrations.py` перевіряє, що `alembic upgrade head` на чистій БД дає рівно схему з моделей.

**Після зміни моделей** створіть нову міграцію і закомітьте файл із `migrations/versions/`:

```bash
DATABASE_URL=sqlite+aiosqlite:///./gen.db .venv/Scripts/python -m alembic upgrade head
DATABASE_URL=sqlite+aiosqlite:///./gen.db .venv/Scripts/python -m alembic revision --autogenerate -m "що змінилось"
rm gen.db
```

## Тест на своїх
Поки `PATIENT_SEND_RESTRICTED=true` (за замовчуванням), нагадування й анкети отримують лише акаунти з `PATIENT_SEND_ALLOWLIST`. Інших пацієнтів бот пропускає, нічого не записуючи в базу, тому після тесту вони отримають нагадування як звичайно.

1. Кожен тестувальник надсилає боту `/myid`. Ці ID через кому додати в `PATIENT_SEND_ALLOWLIST`.
2. У Render → Environment: `AUTO_REMINDERS_ENABLED=true`, `SURVEYS_ENABLED=true`, `CLINICCARDS_WRITE_ENABLED=true`.
3. У ClinicCards кожному потрібна картка з його номером і візит у найближчі 48 год. Картку підключають у боті через «Мої візити», а адміністратор підтверджує запит в адмінці.
4. Анкета приходить того ж дня, через `SURVEY_DELAY_MIN` (120 хв) після кінця візиту зі статусом «Виконано».

Працівники з адмінкою можуть записуватися й отримувати нагадування, але їхній вільний текст у відділ турботи не йде. «Поставити запитання» перевіряйте з акаунта без адмінки.

## Розгортання на Render

Файл [../render.yaml](../render.yaml) описує web-сервіс `bright-backend` (Starter, Франкфурт) і Postgres `bright-db`. Скільки це коштує, дивіться на render.com/pricing.

1. **Створити бота.** У @BotFather: `/newbot` → назва «Bright Dentistry» → username, наприклад `BrightDentistryBot` → токен. Там же задайте аватар (`/setuserpic`). Опис бота, короткий опис і команди бот виставляє сам під час старту.
2. **Підключити репозиторій.** Render → **New → Blueprint** → цей GitHub-репозиторій → Render знайде `render.yaml`.
3. **Ввести секрети.** Render попросить їх один раз:

   | Змінна | Що вписати |
   |---|---|
   | `BRIGHT_BOT_TOKEN` | токен із кроку 1 |
   | `CLINICCARDS_API_KEY` | ключ ClinicCards (той самий, що в `.env.local`) |
   | `BRIGHT_HEAD_ADMIN_IDS` | Telegram ID головних адмінів, через кому |
   | `BRIGHT_ADMIN_IDS` | Telegram ID адміністраторів рецепції |
   | `BRIGHT_DUTY_ADMIN_ID` | ID чергового адміністратора |
   | `PATIENT_SEND_ALLOWLIST` | ID тестових акаунтів, яким бот може писати першим |

   ID можна лишити порожніми, а потім кожен напише боту `/myid`. Після цього впишіть ID у **Environment** і натисніть **Save, rebuild and deploy**.
4. **Деплой.** Render збере сервіс, виконає `alembic upgrade head` і запустить бекенд. Бот сам ставить webhook на `RENDER_EXTERNAL_URL/tg/webhook` із секретом.
5. **Перенести в проєкт.** Render → проєкт «Bright Dentistry» → Production → **Move existing services** → `bright-backend` і `bright-db`. Наступні синхронізації Blueprint цю прив'язку не скидають.

**Перевірка після деплою:**
- `https://<сервіс>.onrender.com/health` → `{"ok": true, "cliniccards": "demo"}`;
- у Telegram: Start → привітання й меню; повідомлення в підтримку → адміну приходить сповіщення;
- адмін: `/admin` → «Синхронізація» → «Перевірити зв'язок».

**Прапорці пілоту** змінюються в Render → Environment, а не в `render.yaml`:

| Змінна | За замовчуванням | Що робить |
|---|---|---|
| `CLINICCARDS_MODE` | `demo` | `live` — читати справжній ClinicCards |
| `PATIENT_SEND_RESTRICTED` | `true` | бот пише першим лише акаунтам з allowlist; відповіді рецепції йдуть усім |
| `AUTO_REMINDERS_ENABLED` | `false` | автоматичні нагадування за `REMINDER_LEAD_HOURS` (48 год) до візиту |
| `CLINICCARDS_WRITE_ENABLED` | `false` | «Підтверджую» → `CONFIRMED` у ClinicCards |
| `CC_STATUS_NO_ANSWER` | порожньо | Статус, якщо пацієнт не відповів за `REMINDER_NO_ANSWER_HOURS` (24 год). Порожньо — статус не змінюємо: «Не додзвонилися» (`NOT_CONFIRMED`) ставить адміністратор після дзвінка |
| `CC_EMPTY_NOTE_TEXT` | `Bright Bot` | ClinicCards не міняє статус візиту з порожнім коментарем. Бот підставляє цей текст лише в зовсім порожній коментар, наявний не змінює. Порожнє значення — рецепція отримає сповіщення змінити статус вручну |
| `SURVEYS_ENABLED` | `false` | автоматичні анкети після статусу VISITED |
| `CALL_QUEUE_AUTOFILL_ENABLED` | `false` | о 18:00 у чергу дзвінків потрапляють завтрашні пацієнти без бота |
| `PHONE_AUTOCONFIRM_SINGLE` | `false` | автопідтвердження прив'язки, якщо за номером знайдено одну картку |

**Що варто знати про Render:**
- Коміти поза `backend/` (наприклад, оновлення каталогу з адмінки сайту) бекенд не перезапускають.
- Postgres доступний лише з внутрішньої мережі Render.
- Резервні копії: Render → bright-db → Backups.
