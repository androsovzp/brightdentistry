import crypto from 'crypto';
import { DELIVERY, PAYMENT } from '@/lib/order';

const TIMEOUT_MS = 10000;

export function isBackendConfigured() {
  return Boolean(process.env.BACKEND_URL && process.env.BACKEND_API_SECRET);
}

// Передає замовлення бекенду на Render: він зберігає його в базі й надсилає в чат через бота.
// requestKey приходить із браузера й не змінюється при повторному натисканні, тому повтор не створює дубля.
export async function sendOrderToBackend(order, requestKey) {
  const { customer, items } = order;
  const payload = {
    customer: {
      first_name: customer.firstName,
      last_name: customer.lastName,
      phone: customer.phone,
      city: customer.city,
      warehouse: customer.warehouse,
      notes: customer.notes,
    },
    items: items.map((i) => ({ ...i, title: i.title.slice(0, 300) })),
    delivery: order.deliveryMethod === DELIVERY.PICKUP ? 'pickup' : 'nova_poshta',
    payment: order.paymentMethod === PAYMENT.AT_CLINIC ? 'at_clinic' : 'prepayment',
  };
  const key = typeof requestKey === 'string' && requestKey ? requestKey : crypto.randomUUID();
  const requestId = crypto.createHash('sha256').update(key).update(JSON.stringify(payload)).digest('hex');

  const response = await fetch(`${process.env.BACKEND_URL.replace(/\/+$/, '')}/api/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.BACKEND_API_SECRET}`,
    },
    body: JSON.stringify({ request_id: requestId, ...payload }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Backend returned ${response.status}`);
  }
  return (await response.json()).number;
}
