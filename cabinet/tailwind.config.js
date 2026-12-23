// Токени спільні з магазином і панеллю: єдине джерело — styles/tokens.js у корені репозиторію.
import tokens from '../styles/tokens.js';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      ...tokens,
      // Значки з повідомлень бота (🗓, 🦷): у Manrope їх немає, а без кольорових шрифтів Windows показує порожній квадрат
      fontFamily: { sans: [...tokens.fontFamily.sans, 'Segoe UI Emoji', 'Segoe UI Symbol', 'Apple Color Emoji', 'Noto Color Emoji'] },
    },
  },
  plugins: [],
};
