/**
 * Utility to send order notifications to Telegram Bot
 */
export async function sendTelegramOrder(orderData) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!botToken || !chatId) {
    console.error('⚠️ [Telegram] Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID environment variables');
    throw new Error('Telegram Bot Token or Chat ID is missing');
  }

  const { orderId, customer, items, total, paymentMethod, deliveryMethod } = orderData;

  // Format Items list
  const itemsText = items
    .map(
      (item, idx) =>
        `<b>${idx + 1}. ${escapeHtml(item.title)}</b>\n   • Код: <code>${escapeHtml(item.code)}</code> | ${item.quantity} шт x ${item.price} грн = <b>${item.quantity * item.price} грн</b>`
    )
    .join('\n\n');

  const message = `
<b>🛍 НОВЕ ЗАМОВЛЕННЯ #${orderId}</b>
<i>Клініка Bright Dentistry</i>
----------------------------------
<b>👤 Клієнт:</b> ${escapeHtml(customer.firstName)} ${escapeHtml(customer.lastName)}
<b>📞 Телефон:</b> ${escapeHtml(customer.phone)}
<b>🚚 Доставка:</b> ${
    deliveryMethod === 'Самовивіз'
      ? 'Самовивіз з клініки (вул. Івана Богуна, 2)'
      : `${escapeHtml(deliveryMethod)} (${escapeHtml(customer.city)}, ${escapeHtml(customer.warehouse)})`
  }
<b>💳 Спосіб оплати:</b> ${escapeHtml(paymentMethod)}
${customer.notes ? `<b>📝 Коментар:</b> ${escapeHtml(customer.notes)}\n` : ''}
----------------------------------
<b>📦 Склад замовлення:</b>

${itemsText}

----------------------------------
<b>💰 ЗАГАЛЬНА СУМА: ${total} грн</b>
  `.trim();

  const url = `https://api.telegram.org/bot${botToken}/sendMessage`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      chat_id: chatId,
      text: message,
      parse_mode: 'HTML',
    }),
  });

  const data = await response.json();
  if (!data.ok) {
    console.error('Telegram API error:', data);
    throw new Error(`Telegram error: ${data.description || 'Unknown error'}`);
  }

  return data;
}

function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
