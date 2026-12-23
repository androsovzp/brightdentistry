import { StrictMode, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import './styles.css';
import App from './App.jsx';
import { createClient } from './api/client.js';
import { Gate } from './auth/Gate.jsx';

function Live({ bot, onLogout, onAuthLost }) {
  const api = useMemo(() => createClient({ onAuthLost }), [onAuthLost]);
  return <App api={api} bot={bot} onLogout={onLogout} />;
}

const root = createRoot(document.getElementById('root'));
const render = (node) => root.render(<StrictMode>{node}</StrictMode>);

// ?demo — вигадана родина без входу. Демо-дані завантажуються лише тоді.
if (new URLSearchParams(window.location.search).has('demo')) {
  import('./api/demo.js').then(({ createDemo }) => render(<App api={createDemo()} bot="https://t.me/" onLogout={async () => {}} />));
} else {
  render(<Gate>{({ id, ...rest }) => <Live key={id} {...rest} />}</Gate>);
}
