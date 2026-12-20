import { getProducts } from '@/lib/data';
import { prepareOrder } from '@/lib/order';
import { isBackendConfigured, sendOrderToBackend } from '@/lib/backend';
import { sendTelegramOrder } from '@/lib/telegram';

export const config = { maxDuration: 20 };

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const result = prepareOrder(req.body, getProducts());
  if (!result.ok) {
    return res.status(result.status).json(result.body);
  }

  try {
    const { order } = result;
    let orderId;
    if (isBackendConfigured()) {
      orderId = await sendOrderToBackend(order, req.body.requestKey);
    } else {
      // Перехідний період: поки BACKEND_URL і BACKEND_API_SECRET не задані, сайт пише в Telegram сам
      orderId = `BD-${Math.floor(100000 + Math.random() * 900000)}`;
      await sendTelegramOrder({ orderId, ...order });
    }
    return res.status(200).json({ success: true, orderId, total: order.total });
  } catch (error) {
    console.error('Error processing order:', error.message);
    return res.status(502).json({
      error: 'Не вдалося надіслати замовлення. Спробуйте ще раз або зателефонуйте: 073 27 626 27.',
    });
  }
}
