// Перевірка замовлення на сервері. Із браузера беремо лише ID товарів і кількість:
// назви, ціни й наявність — завжди з каталогу. Модуль чистий, тести — tests/order.test.mjs.

export const DELIVERY = { NOVA_POSHTA: 'Нова Пошта', PICKUP: 'Самовивіз' };
export const PAYMENT = { PREPAYMENT: 'Передоплата на картку', AT_CLINIC: 'Оплата в клініці при отриманні' };

const MAX_ITEMS = 100;
const MAX_QUANTITY = 99;

function text(value, maxLength) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function fail(status, error, extra = {}) {
  return { ok: false, status, body: { error, ...extra } };
}

// +380XXXXXXXXX, щоб Telegram зробив номер клікабельним; іноземні номери лишаємо як є
export function normalizePhone(phone) {
  const raw = text(phone, 32);
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('380')) return `+${digits}`;
  if (digits.length === 10 && digits.startsWith('0')) return `+38${digits}`;
  if (digits.length === 9) return `+380${digits}`;
  return digits.length >= 10 ? raw : '';
}

/**
 * body: { customer, items: [{ id, quantity }], totalPrice, deliveryMethod, paymentMethod }
 * Повертає { ok: true, order } або { ok: false, status, body }.
 */
export function prepareOrder(body, products) {
  const { customer, items, totalPrice, deliveryMethod, paymentMethod } = body || {};
  if (!customer || !Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) {
    return fail(400, 'Некоректні дані замовлення');
  }

  const pickup = deliveryMethod === DELIVERY.PICKUP;
  const clean = {
    firstName: text(customer.firstName, 100),
    lastName: text(customer.lastName, 100),
    phone: normalizePhone(customer.phone),
    city: pickup ? '' : text(customer.city, 120),
    warehouse: pickup ? '' : text(customer.warehouse, 200),
    notes: text(customer.notes, 1000),
  };
  if (!clean.firstName) return fail(400, 'Вкажіть ім’я');
  if (!clean.phone) return fail(400, 'Перевірте номер телефону');
  if (!pickup && (!clean.city || !clean.warehouse)) {
    return fail(400, 'Вкажіть місто та відділення Нової Пошти');
  }

  const byId = new Map(products.map((p) => [p.id, p]));
  const available = [];
  const lines = [];
  for (const item of items) {
    const quantity = Number(item?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      return fail(400, `Кількість одного товару — від 1 до ${MAX_QUANTITY}`);
    }
    const product = byId.get(item.id ?? item.product?.id); // item.product — сторінки, відкриті до оновлення сайту
    if (!product || product.inStock === false || !(Number(product.price) > 0)) continue;
    available.push(product);
    lines.push({ code: String(product.code), title: product.title, price: Number(product.price), quantity });
  }

  const total = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
  // Кошик зберігається в браузері, тож ціна чи наявність могли змінитися: покупець має підтвердити нову суму
  if (lines.length !== items.length || total !== Number(totalPrice)) {
    return fail(409, 'Ціни або наявність товарів змінилися. Ми оновили кошик — перевірте суму й підтвердьте ще раз.', {
      code: 'CART_CHANGED',
      products: available,
    });
  }

  return {
    ok: true,
    order: {
      customer: clean,
      items: lines,
      total,
      deliveryMethod: pickup ? DELIVERY.PICKUP : DELIVERY.NOVA_POSHTA,
      // Оплата в клініці можлива лише при самовивозі
      paymentMethod: pickup && paymentMethod === PAYMENT.AT_CLINIC ? PAYMENT.AT_CLINIC : PAYMENT.PREPAYMENT,
    },
  };
}
