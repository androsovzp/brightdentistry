# 🦷 Bright Dentistry — Стоматологічна Клініка та Інтернет-Магазин

**Bright Dentistry** — це сучасний, швидкий та адаптивний веб-сайт стоматологічної клініки з вбудованим інтернет-магазином професійних засобів догляду за ротовою порожниною (зубні пасти, щітки, ремінералізуючі гелі, міжзубна гігієна, дитяча стоматологія тощо).

📍 **Стоматологічна клініка Bright Dentistry**:
- **Адреса:** м. Вінниця, вул. Івана Богуна, 2 (район П'ятничани)
- **Телефон:** +380 (73) 276-26-27 (`073 276 2627`)
- **Графік роботи:** Пн – Пт: 09:00 – 19:00 | Сб – Нд: 09:00 – 16:00
- **Instagram:** [@bright_dentistry.ua](https://www.instagram.com/bright_dentistry.ua/)

![Bright Dentistry Banner](public/logo.webp)

---

> ⏳ **Незавершено:** перехід замовлень на одного Telegram-бота — [docs/one-bot-switch.md](docs/one-bot-switch.md).

## 🌟 Основні можливості

- **🛍️ Зручний каталог товарів**:
  - Категоризація (Зубні пасти, Щітки, Мінералізація, Міжзубний догляд, Дитячий догляд тощо).
  - Миттєвий живий пошук за назвою або описом товару.
  - Фільтрація за брендами, ціновим діапазоном, наявністю.
  - Сортування за ціною (від дешевих/дорогих) та за популярністю.

- **🛒 Функціональний кошик & Оформлення замовлення**:
  - Інтерактивна висувна панель кошика (`CartDrawer`) із підрахунком підсумкової вартості.
  - Форма оформлення замовлення (`checkout`) із вибором способу доставки (Нова Пошта, Укрпошта, Самовивіз) та оплати.

- **📱 Інтеграція з Telegram Bot API**:
  - Автоматична передача нових замовлень безпосередньо в Telegram-канал або чат адміністратора клініки в режимі реального часу.

- **💎 Преміальний UI/UX дизайн**:
  - Адаптивна верстка під мобільні пристрої, планшети та ПК.
  - Оформлення на Tailwind CSS у стильних світлих та рожево-блакитних тонах.
  - Швидка модальна картка для детального перегляду товару (`ProductModal`).
  - Система інтерактивних сповіщень (`Toast`).

- **⚡ Максимальна продуктивність**:
  - Побудовано на **Next.js 14** (Static Site Generation / SSG) для розрядки сервера та миттєвого відкриття сторінок.

---

## 🛠️ Стек технологій

- **Frontend Framework**: [Next.js 14](https://nextjs.org/) (Pages Router)
- **UI Бібліотека**: [React 18](https://react.dev/)
- **Стилізація**: [Tailwind CSS 3](https://tailwindcss.com/)
- **Іконки**: [Lucide React](https://lucide.dev/)
- **Управління станом**: Custom React Context Store (`lib/store.js`)
- **Бекенд / API**: Next.js API Routes (`pages/api/order.js`)
- **Сповіщення**: Telegram Bot API (`lib/telegram.js`)
- **Хостинг**: [Vercel](https://vercel.com/) (`vercel.json`)

---

## 📂 Структура проекту

```
Bright Dentistry/
├── components/          # React-компоненти інтерфейсу
│   ├── CartDrawer.jsx   # Висувна панель кошика
│   ├── CategoryCard.jsx # Картка категорії товарів
│   ├── Footer.jsx       # Підвал сайту
│   ├── Header.jsx       # Шапка з навігацією та пошуком
│   ├── Hero.jsx         # Головний промо-банер
│   ├── Layout.jsx       # Базовий макет сторінки
│   ├── ProductCard.jsx  # Картка товару в каталозі
│   ├── ProductModal.jsx # Модальне вікно перегляду товару
│   └── Toast.jsx        # Вспливаючі сповіщення
├── lib/                 # Модулі бізнес-логіки та роботи з даними
│   ├── data.js          # Завантаження товарів та категорій
│   ├── store.js         # Глобальний стан (кошик, фільтри, нотифікації)
│   └── telegram.js      # Відправка сповіщень в Telegram
├── pages/               # Сторінки Next.js
│   ├── api/
│   │   └── order.js     # Обробник оформлення замовлення
│   ├── catalog/
│   │   ├── [category].jsx # Фільтрація каталогу за категорією
│   │   └── index.jsx    # Загальна сторінка каталогу
│   ├── _app.jsx         # Глобальний провайдер контексту та стилів
│   ├── checkout.jsx     # Сторінка оформлення замовлення
│   └── index.jsx        # Головна сторінка
├── public/              # Зображення та статичні файли
├── styles/              # Глобальні CSS стилі
├── categories.json      # Структура категорій товарів
├── products.json        # База даних товарів
├── tailwind.config.js   # Налаштування тем та кольорів Tailwind
├── vercel.json          # Конфігурація для розгортання на Vercel
└── package.json         # Залежності та скрипти проекту
```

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

### 5. Збірка для продакшну
```bash
npm run build
npm run start
```

---

## ☁️ Деплойment (Vercel)

Проект повністю оптимізовано для публікації на [Vercel](https://vercel.com/):

1. Підключіть ваш GitHub репозиторій `androsovzp/brightdentistry` у панелі Vercel.
2. Вкажіть змінні оточення `BACKEND_URL`, `BACKEND_API_SECRET`, `ADMIN_PASSWORD` та `GITHUB_TOKEN` у налаштуваннях проекту (Environment Variables). Замовлення приймає бекенд, а в Telegram їх надсилає бот — див. [backend/README.md](backend/README.md).
3. Натисніть **Deploy**.

---

## 📄 Ліцензія

Проект розроблено для **Bright Dentistry**. Усі права захищено.
