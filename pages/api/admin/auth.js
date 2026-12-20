import { checkPassword, createAdminToken, isAdminConfigured, sessionCookie, verifyAdminAuth } from '@/lib/adminAuth';
import { clearAttempts, clientAddress, startAttempt } from '@/lib/loginLimit';

export default async function handler(req, res) {
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ authenticated: verifyAdminAuth(req) });
  }

  if (req.method === 'POST') {
    if (!isAdminConfigured()) {
      return res.status(503).json({
        success: false,
        message: 'Вхід вимкнено: у налаштуваннях сервера не задано ADMIN_PASSWORD',
      });
    }

    const address = clientAddress(req);
    const { allowed, retryAfter } = startAttempt(address);
    if (!allowed) {
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        success: false,
        message: `Забагато невдалих спроб. Спробуйте за ${Math.ceil(retryAfter / 60)} хв`,
      });
    }

    if (!checkPassword(req.body?.password)) {
      await new Promise((r) => setTimeout(r, 500));
      return res.status(401).json({ success: false, message: 'Невірний пароль адміністратора' });
    }

    clearAttempts(address);
    res.setHeader('Set-Cookie', sessionCookie(createAdminToken()));
    return res.status(200).json({ success: true, message: 'Авторизація успішна' });
  }

  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', sessionCookie(''));
    return res.status(200).json({ success: true, message: 'Сесію завершено' });
  }

  return res.status(405).json({ message: 'Method Not Allowed' });
}
