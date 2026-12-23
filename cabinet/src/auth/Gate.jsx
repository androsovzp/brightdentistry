import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from '../api/client.js';
import { Icon, Out } from '../components/ui.jsx';
import { PHONE, tel } from '../lib/clinic.js';
import { go } from '../lib/hooks.js';
import { inFrame, ready, takeCode, takeInitData } from './telegram.js';

const WAS = 'cab.was'; // у цьому браузері вже входили: пояснюємо, що сеанс завершився
const was = {
  get: () => { try { return localStorage.getItem(WAS) === '1'; } catch { return false; } },
  set: (on) => { try { if (on) localStorage.setItem(WAS, '1'); else localStorage.removeItem(WAS); } catch { /* приватний режим */ } },
};

const VIEWS = {
  base: { mascot: true, title: 'Мій Bright', text: 'Ваші візити та повідомлення від Відділу турботи Bright.' },
  old: { icon: 'clock', title: 'Посилання вже не діє', text: 'Воно працює 5 хвилин і лише один раз. Відкрийте кабінет із бота ще раз або увійдіть тут.' },
  end: { icon: 'lock', title: 'Увійдіть ще раз', text: 'Ви давно не відкривали кабінет, тому ми завершили сеанс. Так ваші дані захищені.' },
  closed: { icon: 'lock', title: 'Кабінет ще не відкрито', text: 'Ми відкриваємо його поступово. Ваші візити й повідомлення є в боті.', button: 'Відкрити бот' },
  frame: { icon: 'monitor', title: 'Відкрийте кабінет у браузері', text: 'У веб-версії Telegram вхід не зберігається. Бот надішле посилання, яке відкриється в новій вкладці.', button: 'Отримати посилання' },
  net: { icon: 'wifi-off', title: "Немає зв'язку", text: 'Перевірте інтернет і спробуйте ще раз. Щоб дізнатися час візиту, можна зателефонувати.' },
};

export function Entry({ icon, mascot, title, text, children }) {
  return (
    <div className="cab">
      <main className="cab-entry">
        <span className="logo-img h-12 w-28" role="img" aria-label="Bright Dentistry" />
        {mascot && <span className="mascot mascot-adults" />}
        {icon && <span className="access-lock"><Icon name={icon} className="h-6 w-6" /></span>}
        <h1 className="cab-title">{title}</h1>
        <p className="max-w-read">{text}</p>
        {children}
      </main>
    </div>
  );
}
export const NoWay = () => (
  <p className="text-sm text-ink-soft">Не виходить увійти? Зателефонуйте: <a className="link inline-flex min-h-tap items-center whitespace-nowrap" href={tel(PHONE)}>{PHONE}</a></p>
);

export function Opening() {
  return (
    <div className="cab">
      <main className="cab-entry">
        <span className="logo-img h-12 w-28" role="img" aria-label="Bright Dentistry" />
        <span className="spinner spinner-pink !h-8 !w-8" role="status" aria-label="Відкриваємо" />
        <p className="text-h3">Відкриваємо ваш кабінет</p>
      </main>
    </div>
  );
}

// Показує кабінет лише людині з чинним сеансом. children({ onLogout, onAuthLost })
export function Gate({ children }) {
  const [state, setState] = useState({ view: 'checking', bot: null, login: 0 });
  const started = useRef(false);

  // Чи є чинний сеанс. otherwise — що показати, якщо немає
  const check = useCallback(async (otherwise) => {
    try {
      const { signed, bot } = await auth.session();
      if (signed) was.set(true);
      setState((s) => ({ login: s.login, bot, view: signed ? 'in' : otherwise || (was.get() ? 'end' : 'base') }));
    } catch {
      setState((s) => ({ ...s, view: 'net' }));
    }
  }, []);

  const start = useCallback(async () => {
    const initData = takeInitData();
    const code = takeCode();
    if (inFrame()) { await check('frame'); return; }
    if (!initData && !code) { await check(); return; }
    setState((s) => ({ ...s, view: 'checking' }));
    try {
      await auth.login(initData ? { init_data: initData } : { code });
      setState((s) => ({ ...s, login: s.login + 1 })); // нова людина в цій вкладці починає з чистого екрана
      await check();
    } catch (e) {
      // Дані Telegram діють один раз: після оновлення сторінки входить уже наявний сеанс
      await check(e.code === 'closed' ? 'closed' : e.status === 0 ? 'net' : 'old');
    }
  }, [check]);

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      ready();
      start();
    }
    const onHash = () => { if (/^#\/login\/|tgWebAppData=/.test(window.location.hash)) start(); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [start]);

  const onAuthLost = useCallback(() => setState((s) => (s.view === 'in' ? { ...s, view: 'end' } : s)), []);
  const onLogout = useCallback(async () => {
    await auth.logout();
    was.set(false);
    setState((s) => ({ ...s, view: 'checking' })); // спершу прибираємо дані з екрана
    go('home');
    await check('base');
  }, [check]);

  // Після «сеанс завершився» бот міг бути ще невідомий: дізнаємося адресу для кнопки входу
  useEffect(() => { if (state.view === 'end' && !state.bot) check('end'); }, [state.view, state.bot, check]);

  if (state.view === 'checking') return <Opening />;
  if (state.view === 'in') return children({ onLogout, onAuthLost, bot: state.bot, id: state.login });
  const v = VIEWS[state.view];
  return (
    <Entry {...v}>
      <div className="grid w-full gap-2">
        {state.view === 'net' ? (
          <>
            <button type="button" className="btn-primary" onClick={() => { setState((s) => ({ ...s, view: 'checking' })); check(); }}>Спробувати ще раз</button>
            <a className="btn-secondary" href={tel(PHONE)}><Icon name="phone" />Подзвонити</a>
          </>
        ) : state.bot
          ? <Out className="btn-primary" href={state.view === 'closed' ? state.bot : `${state.bot}?start=cabinet`}><Icon name="send" />{v.button || 'Увійти через Telegram'}</Out>
          : <p className="text-sm font-bold">Telegram зараз не відповідає. Спробуйте за кілька хвилин.</p>}
      </div>
      {state.view !== 'net' && <NoWay />}
    </Entry>
  );
}
