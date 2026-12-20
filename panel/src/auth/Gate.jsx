import { useCallback, useEffect, useRef, useState } from 'react';
import { Ban, Clock, Loader2, RefreshCw, Send, WifiOff } from 'lucide-react';
import logo from '../assets/logo.svg';
import { auth, OfflineError } from '../api/client.js';

const CHECK_MS = 60_000;

// Код з адреси #/login/КОД, куди веде кнопка в боті. Одразу прибираємо його з адреси й історії.
function takeCode() {
  const m = window.location.hash.match(/^#\/login\/([^/]+)/);
  if (!m) return null;
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/`);
  return m[1];
}

const BAD_CODE = 'Код не підійшов або вже не діє. Візьміть новий у боті.';

// Показує панель лише працівникові з чинним входом. children(me, logout, check)
export function Gate({ children }) {
  // view: checking | entering | browser | expired | off | net | in
  const [state, setState] = useState({ view: 'checking' });
  const [error, setError] = useState('');
  const entering = useRef(false);
  const started = useRef(false);

  const check = useCallback(async () => {
    if (entering.current) return;
    let next;
    try {
      const s = await auth.session();
      if (entering.current) return; // поки питали, почався вхід за кодом — він важливіший
      next = (prev) => {
        if (s.me) return JSON.stringify(s.me) === JSON.stringify(prev.me) ? prev : { view: 'in', me: s.me };
        const view = s.disabled ? 'off' : ['in', 'expired'].includes(prev.view) ? 'expired' : 'browser';
        return { view, loginUrl: s.loginUrl };
      };
    } catch {
      // Відкриту панель через збій зв'язку не ховаємо
      next = (prev) => (prev.view === 'in' ? prev : { view: 'net' });
    }
    setState(next);
  }, []);

  const login = useCallback(async (code) => {
    entering.current = true;
    setError('');
    setState((prev) => ({ ...prev, view: 'entering' }));
    let failed = null;
    try {
      const { me } = await auth.login(code);
      setState({ view: 'in', me });
    } catch (e) {
      failed = e;
    }
    entering.current = false;
    if (!failed) return;
    if (failed instanceof OfflineError) { setState({ view: 'net' }); return; }
    setError(BAD_CODE);
    setState({ view: 'checking' });
    await check();
  }, [check]);

  const logout = useCallback(async () => {
    await auth.logout();
    setState({ view: 'checking' });
    await check();
  }, [check]);

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      const code = takeCode();
      if (code) login(code); else check();
    }
    const onHash = () => { const code = takeCode(); if (code) login(code); };
    // Вхід міг відбутися в сусідній вкладці, а доступ — зникнути
    const onFocus = () => { if (document.visibilityState === 'visible') check(); };
    const timer = setInterval(onFocus, CHECK_MS);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [check, login]);

  useEffect(() => { if (state.view !== 'in') document.title = 'Вхід · Команда'; }, [state.view]);

  if (state.view === 'in') return children(state.me, logout, check);
  return <LoginScreen view={state.view} loginUrl={state.loginUrl} error={error} onCode={login} onRetry={check} />;
}

const VIEWS = {
  checking: { icon: Loader2, spin: true, title: 'Відкриваємо панель', text: 'Це займе кілька секунд.' },
  entering: { icon: Loader2, spin: true, title: 'Входимо', text: 'Це займе кілька секунд.' },
  browser: { title: 'Панель команди', text: 'Вхід лише для працівників клініки. Пароля немає: вас упізнає бот у Telegram.', form: true },
  expired: { icon: Clock, tone: 'bg-status-attention-soft text-status-attention', title: 'Сеанс завершився', text: 'Увійдіть знову. Незавершені відповіді збережено.', form: true },
  off: { icon: Ban, title: 'Доступ вимкнено', text: 'Головний адміністратор вимкнув доступ для вашого акаунта. Якщо це помилка, зверніться до нього.' },
  net: { icon: WifiOff, tone: 'bg-status-error-soft text-status-error', title: "Немає зв'язку", text: "Не вдалося з'єднатися з сервером. Перевірте інтернет і спробуйте ще раз.", retry: true },
};

function LoginScreen({ view, loginUrl, error, onCode, onRetry }) {
  const v = VIEWS[view];
  const Icon = v.icon;
  return (
    <main className="login">
      <div className="login-card" aria-busy={Boolean(v.spin)}>
        <img src={logo} alt="Bright Dentistry" className="h-10 w-auto" />
        {Icon && <span className={`login-icon ${v.tone || ''}`}><Icon size={28} aria-hidden="true" className={v.spin ? 'animate-spin motion-reduce:animate-none' : ''} /></span>}
        <div className="grid gap-2" role="status">
          <h1 className="text-h3 font-extrabold">{v.title}</h1>
          <p className="text-row text-ink-soft">{v.text}</p>
        </div>
        {v.form && <LoginForm loginUrl={loginUrl} error={error} onCode={onCode} />}
        {v.retry && <button type="button" className="btn-primary w-full" onClick={onRetry}><RefreshCw size={18} aria-hidden="true" />Спробувати ще раз</button>}
      </div>
    </main>
  );
}

function LoginForm({ loginUrl, error, onCode }) {
  const [code, setCode] = useState('');
  const [touched, setTouched] = useState(false);
  const clean = code.replace(/[^\p{L}\d]/gu, '');
  const message = touched ? '' : error;
  return (
    <>
      {loginUrl
        ? <a className="btn-primary w-full" href={loginUrl} target="_blank" rel="noreferrer"><Send size={18} aria-hidden="true" />Увійти через Telegram</a>
        : <p className="text-small text-ink-muted">Telegram зараз недоступний. Увійти можна за кодом.</p>}
      <form
        className="w-full border-t border-ink-line pt-4 text-left" noValidate
        onSubmit={(e) => { e.preventDefault(); if (clean) onCode(clean); }}
      >
        <label className="field-label" htmlFor="login-code">Код від бота</label>
        <div className="flex gap-2">
          <input
            id="login-code" className="field min-w-0 flex-1 uppercase tracking-widest" value={code} maxLength={16}
            autoComplete="one-time-code" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
            aria-invalid={Boolean(message)} aria-describedby={message ? 'login-error' : 'login-hint'}
            onChange={(e) => { setCode(e.target.value); setTouched(true); }}
          />
          <button type="submit" className="btn-secondary shrink-0" disabled={!clean}>Увійти</button>
        </div>
        {message
          ? <p id="login-error" className="field-error" role="alert">{message}</p>
          : <p id="login-hint" className="field-hint">Якщо Telegram на іншому пристрої: команда /panel у боті.</p>}
      </form>
    </>
  );
}
