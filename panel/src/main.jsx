import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import './styles.css';
import App from './App.jsx';
import { createDemoServer } from './api/demo.js';

// Єдине місце, де обираємо джерело даних. Справжній сервер матиме ті самі методи.
const api = createDemoServer();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App api={api} />
  </StrictMode>,
);
