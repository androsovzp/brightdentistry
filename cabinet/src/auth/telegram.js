// Кабінет усередині Telegram (Mini App). Свій невеликий код замість стороннього скрипта telegram.org:
// CSP дозволяє лише власні скрипти, а потрібні тут чотири команди.
const proxy = () => window.TelegramWebviewProxy;
const external = () => (typeof window.external?.notify === 'function' ? window.external : null);

export const inTelegram = () => Boolean(proxy() || external());
// Веб-версія Telegram показує кабінет у рамці чужого сайту: браузер не збереже там cookie входу
export const inFrame = () => window.self !== window.top;

function post(eventType, eventData = {}) {
  if (proxy()) proxy().postEvent(eventType, JSON.stringify(eventData));
  else external()?.notify(JSON.stringify({ eventType, eventData }));
}

export function ready() {
  if (!inTelegram()) return;
  post('web_app_ready');
  post('web_app_expand');
}

// Підписані Telegram дані з адреси #tgWebAppData=… Одразу прибираємо їх з адреси й історії.
export function takeInitData() {
  const hash = window.location.hash.slice(1);
  if (!hash.includes('tgWebAppData=')) return null;
  const data = new URLSearchParams(hash.slice(hash.indexOf('tgWebApp'))).get('tgWebAppData');
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/home`);
  return data;
}

// Одноразовий код з адреси #/login/КОД, куди веде кнопка в боті
export function takeCode() {
  const m = window.location.hash.match(/^#\/login\/([^/?&]+)/);
  if (!m) return null;
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/home`);
  return m[1];
}

// Посилання назовні (мапа, календар, бот): із Mini App їх відкриває сам Telegram
export function openOutside(e) {
  if (!inTelegram()) return;
  const url = new URL(e.currentTarget.href);
  if (!url.protocol.startsWith('http')) return;
  e.preventDefault();
  if (url.hostname === 't.me') post('web_app_open_tg_link', { path_full: url.pathname + url.search });
  else post('web_app_open_link', { url: url.href });
}
