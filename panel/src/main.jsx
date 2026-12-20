import { StrictMode, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import './styles.css';
import App from './App.jsx';
import { createServer } from './api/client.js';
import { Gate } from './auth/Gate.jsx';

function Live({ me, logout, check }) {
  const api = useMemo(() => createServer(me, { onAuthLost: check }), [me, check]);
  return <App api={api} onLogout={logout} />;
}

const root = createRoot(document.getElementById('root'));
const render = (node) => root.render(<StrictMode>{node}</StrictMode>);

// ?demo — вигадані люди й розмови без входу. Демо-дані завантажуються лише тоді.
if (new URLSearchParams(window.location.search).has('demo')) {
  import('./api/demo.js').then(({ createDemoServer }) => render(<App api={createDemoServer()} />));
} else {
  // key: інша людина в тій самій вкладці починає з чистого екрана
  render(<Gate>{(me, logout, check) => <Live key={me.id} me={me} logout={logout} check={check} />}</Gate>);
}
