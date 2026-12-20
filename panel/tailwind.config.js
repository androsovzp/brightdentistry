// Токени спільні з магазином: єдине джерело — styles/tokens.js у корені репозиторію.
import tokens from '../styles/tokens.js';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: { extend: tokens },
  plugins: [],
};
