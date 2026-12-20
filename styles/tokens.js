/**
 * Bright Dentistry — дизайн-токени. Єдине джерело кольорів, шрифтів, розмірів, радіусів і тіней.
 * Підключені в tailwind.config.js як theme.extend. Довільних значень (bg-[#...], text-[11px]) у верстці не використовуємо.
 *
 * Палітра `pink` замінює стандартну pink Tailwind; решта назв нічого стандартного не перекриває.
 * Брейкпоінти — стандартні Tailwind: база = телефон (проєктуємо під 390 px), md = 768, xl = 1280.
 *
 * Контраст (WCAG 2.2 AA):
 *  - білий текст будь-якого розміру — лише на pink-600 і темніше (5,3:1+);
 *  - pink-500 — великі заголовки від 24 px (3,9:1) і декор, не дрібний текст;
 *  - sun (акція) — лише фон бейджа з текстом ink, ніколи не колір тексту на білому;
 *  - рамка поля форми (ink-field) — 3,4:1 на білому.
 */
module.exports = {
  colors: {
    pink: {
      50: '#FFF1F7',  // фон секцій, наведення на рядок
      100: '#FFE1EF', // чіпси, плитки потреб, бейдж віку
      200: '#FFC4E1', // рамка другорядної кнопки, розділювачі на рожевому
      300: '#FF97CA', // декор: сердечка, іскри
      400: '#F65FAE', // декор, ілюстрації
      500: '#E8339A', // великі рожеві площі під заголовками ≥ 24 px, градієнти
      600: '#C61E8E', // колір логотипа: головні кнопки, посилання, рожеві блоки з текстом
      700: '#A1166F', // наведення на головну кнопку, текст другорядної кнопки
      800: '#7B1155', // натискання, текст на pink-100
      900: '#4E0B37', // підвал
    },
    ink: {
      DEFAULT: '#2B1A27', // основний текст, ціни (16,4:1 на білому)
      soft: '#5C4757',    // другорядний текст (8,4:1)
      muted: '#7A6574',   // підписи, стара ціна, код товару (5,3:1)
      line: '#EADCE4',    // рамки, розділювачі
      field: '#9C8494',   // рамка поля форми
    },
    paper: {
      DEFAULT: '#FFFFFF', // картки товарів, форми, кошик
      warm: '#FFF8F4',    // фон сторінки
    },
    sun: { DEFAULT: '#FFD23F', soft: '#FFF3C4' },   // акція: бейдж −N% (ink на sun 11,4:1)
    success: { DEFAULT: '#1E7A4C', soft: '#E3F4EA' },
    warning: { DEFAULT: '#9A5200', soft: '#FFF1DC' },
    danger: { DEFAULT: '#C2272D', soft: '#FDE7E8' },
    stock: { out: '#6B5F69', soft: '#F1ECEF' },     // «Немає в наявності», неактивні кнопки
  },

  fontFamily: {
    // Одна сім'я, 3 накреслення (500/700/800), self-hosted: npm i @fontsource/manrope (підключено в pages/_app.jsx)
    sans: ['Manrope', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
  },

  fontSize: {
    // Мінімум у системі — 12 px. Телефон: text-h1-m / text-h2-m, з md: — text-h1 / text-h2.
    'display': ['2.5rem', { lineHeight: '1.05', fontWeight: '800', letterSpacing: '-0.02em' }],   // 40 — перший екран, десктоп
    'h1': ['2rem', { lineHeight: '1.1', fontWeight: '800', letterSpacing: '-0.015em' }],           // 32
    'h1-m': ['1.75rem', { lineHeight: '1.12', fontWeight: '800', letterSpacing: '-0.015em' }],     // 28
    'h2': ['1.5rem', { lineHeight: '1.2', fontWeight: '800', letterSpacing: '-0.01em' }],          // 24
    'h2-m': ['1.375rem', { lineHeight: '1.2', fontWeight: '800', letterSpacing: '-0.01em' }],      // 22
    'h3': ['1.125rem', { lineHeight: '1.3', fontWeight: '700' }],                                  // 18
    'body': ['1rem', { lineHeight: '1.55', fontWeight: '500' }],                                    // 16
    'body-strong': ['1rem', { lineHeight: '1.4', fontWeight: '700' }],
    'card-title': ['0.875rem', { lineHeight: '1.35', fontWeight: '700' }],                          // 14 — назва на картці
    'small': ['0.8125rem', { lineHeight: '1.4', fontWeight: '500' }],                               // 13
    'micro': ['0.75rem', { lineHeight: '1.3', fontWeight: '700' }],                                 // 12 — бейджі, лічильники
    'price-lg': ['1.75rem', { lineHeight: '1', fontWeight: '800' }],                                // 28 — сторінка товару
    'price-md': ['1.25rem', { lineHeight: '1', fontWeight: '800' }],                                // 20 — картка
    'price-sm': ['1rem', { lineHeight: '1', fontWeight: '800' }],                                   // 16 — кошик, пошук
  },

  spacing: {
    // База — стандартна шкала Tailwind (1 = 4 px). Додаткові:
    'tap': '2.75rem',      // 44 px — мінімальна зона дотику
    '18': '4.5rem',        // 72 px — фото в кошику
    'header-m': '3.5rem',  // 56 px — мобільна шапка (≤ 64)
    'header-d': '4.5rem',  // 72 px — верхній рядок десктопної шапки
    'header-full': '7.5rem', // 120 px — уся десктопна шапка (72 + 48)
    'tile': '7.25rem',     // 116 px — мінімальна висота плитки
  },

  maxWidth: {
    content: '75rem',   // 1200 px
    drawer: '26.25rem', // 420 px — кошик-панель, меню
    dialog: 'min(56rem, calc(100vw - 4rem))', // вікно товару
  },

  maxHeight: {
    dialog: 'min(44rem, calc(100dvh - 4rem))', // вікно товару: завжди з відступом від країв екрана
  },

  borderRadius: {
    'field': '0.5rem',  // 8 — поля форми, бейджі
    'thumb': '0.75rem', // 12 — фото в кошику, сповіщення
    'card': '1rem',     // 16 — картка товару, акордеон
    'tile': '1.5rem',   // 24 — плитки, рожеві блоки, банер
    // кнопки й чіпси — стандартний rounded-full
  },

  boxShadow: {
    'card': '0 1px 2px rgba(43,26,39,.06), 0 2px 8px rgba(43,26,39,.04)',
    'raised': '0 4px 16px rgba(43,26,39,.08)',   // наведення на картку, липка нижня панель
    'overlay': '0 16px 48px rgba(43,26,39,.18)', // кошик-панель, меню, нижня панель фільтрів
    'focus': '0 0 0 3px #FFFFFF, 0 0 0 5px #C61E8E', // видимий фокус на будь-якому фоні
  },

  transitionDuration: { fast: '120ms', base: '180ms' }, // усе ≤ 200 мс
  transitionTimingFunction: { soft: 'cubic-bezier(.2,.8,.2,1)' }, // ease-soft

  animation: { pop: 'pop 180ms ease-out' }, // «стрибок» кнопки після додавання в кошик

  aspectRatio: {
    'product': '1 / 1',   // квадратна біла підкладка під фото товару
    'banner-d': '16 / 6', // банер, десктоп
    'banner-m': '4 / 5',  // банер, телефон
    'tile': '4 / 3',      // плитка категорії з маскотом
  },
};
