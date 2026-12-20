// Запити до бекенда. Адреса та сама, що й у панелі: /api/ передає nginx (у Docker) або Vite (npm run dev).
export class OfflineError extends Error {
  constructor() {
    super("немає зв'язку");
    this.name = 'OfflineError';
  }
}

export class ApiError extends Error {
  constructor(status) {
    super(`помилка сервера (${status})`);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function call(path, body) {
  let res;
  try {
    res = await fetch(`/api/panel${path}`, body === undefined ? { cache: 'no-store' } : {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Panel': '1' }, body: JSON.stringify(body),
    });
  } catch {
    throw new OfflineError();
  }
  if (res.status >= 502) throw new OfflineError(); // сервер перезапускається або вимкнений
  if (!res.ok) throw new ApiError(res.status);
  return res.json();
}

export const auth = {
  session: () => call('/session'),
  login: (code) => call('/login', { code }),
  logout: () => call('/logout', {}),
};

// Поки бекенд уміє лише вхід: імена й роль справжні, розмов ще немає.
// Далі цей об'єкт отримає ті самі методи, що й демо-сервер (перелік — у panel/README.md).
export function createServer(me) {
  const state = {
    loading: false, online: true, testMode: false, staleCards: false, cardsUpdatedAt: null,
    meId: me.id, role: me.role, staff: [{ id: me.id, name: me.name, canEditTexts: me.canEditTexts }], sources: [], dialogs: [],
  };
  return { pending: true, subscribe: () => () => {}, getState: () => state };
}
