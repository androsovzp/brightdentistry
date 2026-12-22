# 🦷 Bright Dentistry — Стоматологічна Клініка та Інтернет-Магазин

**Bright Dentistry** — це сучасний, швидкий та адаптивний веб-сайт стоматологічної клініки з вбудованим інтернет-магазином професійних засобів догляду за ротовою порожниною (зубні пасти, щітки, ремінералізуючі гелі, міжзубна гігієна, дитяча стоматологія тощо).

📍 **Стоматологічна клініка Bright Dentistry**:
- **Адреса:** м. Вінниця, вул. Івана Богуна, 2 (район П'ятничани)
- **Телефон:** +380 (73) 276-26-27 (`073 276 2627`)
- **Графік роботи:** Пн – Пт: 09:00 – 19:00 | Сб – Нд: 09:00 – 16:00
- **Instagram:** [@bright_dentistry.ua](https://www.instagram.com/bright_dentistry.ua/)

![Bright Dentistry Banner](public/images/logo.webp)

---

📚 **Документація про все в проєкті** (магазин, бот, вебпанель, бекенд, розгортання, стан) — у [docs/](docs/README.md).

> ⏳ **Незавершено:** перехід замовлень на одного Telegram-бота — [docs/one-bot-switch.md](docs/one-bot-switch.md).

## Що вміє сайт

- **Каталог:** шість категорій, сортування за ціною, фільтри «Акції» і «В наявності» (з'являються, коли є що фільтрувати). Вибір зберігається в адресі сторінки.
- **Пошук:** за назвою, описом, кодом і брендом українською («курапрокс»), з підказками.
- **Сторінка товару** з власною адресою (`/product/000076`) і даними для Google, кошик-панель, оформлення з Новою Поштою або самовивозом.
- **Прайс** із версією для друку.
- **Адмінка** (`/admin`): товари, знижки, категорії, банери. Зміни зберігаються комітом у GitHub, після чого Vercel оновлює сайт.

Ціни й наявність у замовленні завжди перевіряє сервер за каталогом (`lib/order.js`).

## Стек

Next.js 15 (Pages Router), React 18, Tailwind CSS 3, Lucide, шрифт Manrope з власного домену. Сайт — на Vercel, бекенд і бот (`backend/`) — на Render.

## Структура

```
components/          екрани й блоки магазину
  ui/                базові елементи: діалог, ціна, поле форми, картка вибору…
  CatalogView.jsx    спільний екран каталогу та категорії
  AdminLayout.jsx    каркас адмінки
lib/
  data.js            увесь каталог (важкий: у шапці й кошику — лише через useCatalog.js)
  search.js          пошук            store.js     кошик і сповіщення
  site.js            контакти         format.js    ціни, числівники, телефон
  categories.js      картинки й описи категорій
  order.js           перевірка замовлення на сервері
  githubJson.js      збереження каталогу в GitHub: зміни двох адміністраторів не затирають одна одну
  adminAuth.js       вхід в адмінку   loginLimit.js  пауза після невдалих спроб
  uploadImage.js     перевірка фото
pages/               сторінки, /admin і /api
public/data/         каталог: products.json, categories.json, banners.json
styles/
  tokens.js          кольори, розміри, тіні — єдине джерело
  globals.css        базові стилі й класи компонентів
tests/               npm test
backend/             Telegram-бот і API замовлень (Python)
panel/               вебпанель команди клініки (Vite)
docs/                документація; design-system/ — правила й візуальний еталон дизайну
```

Телефон, адреса й графік записані в одному місці — `lib/site.js`. Винятки: `openingHours` і адреса для пошукових систем у `pages/_app.jsx`.

---

## 🚀 Швидкий запуск розробки

### 1. Клонування репозиторію
```bash
git clone https://github.com/androsovzp/brightdentistry.git
cd brightdentistry
```

### 2. Встановлення залежностей
```bash
npm install
```

### 3. Налаштування змінних оточення
Створіть файл `.env.local` у корені проекту за зразком `.env.example`:

```env
BACKEND_URL=https://bright-backend-umt1.onrender.com
BACKEND_API_SECRET=same_value_as_SITE_API_SECRET_on_Render
ADMIN_PASSWORD=your_admin_password
GITHUB_TOKEN=your_github_token
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

### 4. Запуск у режимі розробника
```bash
npm run dev
```
Відкрийте [http://localhost:3000](http://localhost:3000) у вашому браузері.

### Бот, база й панель команди
```bash
docker compose up --build -d
```
Панель — http://localhost:5180, бекенд — http://localhost:8000/health. Подробиці: [backend/README.md](backend/README.md), [panel/README.md](panel/README.md). Магазин запускається окремо, через `npm run dev`.

### 5. Перевірка перед публікацією
```bash
npm test
npm run build
npm run start
```

---

## ☁️ Деплойment (Vercel)

Проект повністю оптимізовано для публікації на [Vercel](https://vercel.com/):

1. Підключіть ваш GitHub репозиторій `androsovzp/brightdentistry` у панелі Vercel.
2. Вкажіть змінні оточення (без `ADMIN_PASSWORD` вхід в адмінку вимкнено; пароль має бути довгим і випадковим) `BACKEND_URL`, `BACKEND_API_SECRET`, `ADMIN_PASSWORD` та `GITHUB_TOKEN` у налаштуваннях проекту (Environment Variables). Замовлення приймає бекенд, а в Telegram їх надсилає бот — див. [backend/README.md](backend/README.md).
3. Натисніть **Deploy**.

---

## 📄 Ліцензія

Проект розроблено для **Bright Dentistry**. Усі права захищено.
