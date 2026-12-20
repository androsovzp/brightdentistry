"""Замовлення магазину: спершу зберігаємо, потім надсилаємо в чат замовлень.

Надсилання — «щонайменше один раз»: якщо процес зупиниться між відповіддю Telegram і записом у базу,
повідомлення може прийти двічі. Загублене замовлення гірше за дубль, а номер у них однаковий.
"""
from __future__ import annotations

import logging
import secrets
from datetime import timedelta
from html import escape
from typing import TYPE_CHECKING

from aiogram.exceptions import TelegramAPIError, TelegramMigrateToChat
from sqlalchemy import and_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.config import get_settings
from app.db.helpers import insert_ignore
from app.db.models import Order
from app.db.session import session_scope
from app.services.notify import notify_staff
from app.services.staff import fallback_recipients

if TYPE_CHECKING:
    from app.api.orders import OrderIn

log = logging.getLogger("orders")

FIRST_RETRY_AFTER = timedelta(minutes=1)  # перша спроба йде одразу після відповіді сайту
RETRY_EVERY = timedelta(minutes=3)
RETRY_FOR = timedelta(days=3)
ALERT_AFTER_ATTEMPTS = 3
MESSAGE_LIMIT = 3800  # у Telegram 4096, лишаємо запас

PAYMENT = {"prepayment": "Передоплата на картку", "at_clinic": "Оплата в клініці при отриманні"}


# ---------------------------------------------------------------- створення
async def create(session: AsyncSession, data: OrderIn) -> Order:
    """Повтор того самого запиту (мережевий збій, подвійне натискання) повертає вже створене замовлення."""
    by_request = select(Order).where(Order.request_id == data.request_id)
    if existing := await session.scalar(by_request):
        return existing
    items = [{"code": i.code, "title": i.title, "price_kop": int(i.price * 100), "quantity": i.quantity} for i in data.items]
    await insert_ignore(session, Order, {
        "request_id": data.request_id,
        "number": await _free_number(session),
        **data.customer.model_dump(),
        "delivery": data.delivery,
        "payment": data.payment,
        "items": items,
        "total_kop": sum(i["price_kop"] * i["quantity"] for i in items),
    }, ["request_id"])
    return (await session.scalars(by_request)).one()


async def _free_number(session: AsyncSession) -> str:
    while True:
        number = f"BD-{100_000 + secrets.randbelow(900_000)}"
        if await session.scalar(select(Order.id).where(Order.number == number)) is None:
            return number


# ---------------------------------------------------------------- текст
def money(kop: int) -> str:
    return f"{kop // 100} грн" if kop % 100 == 0 else f"{kop / 100:.2f} грн".replace(".", ",")


def render(order: Order) -> list[str]:
    """Повідомлення для чату. Дуже довге замовлення ділиться між товарами на кілька повідомлень."""
    place = ("Самовивіз з клініки (вул. Івана Богуна, 2)" if order.delivery == "pickup"
             else f"Нова Пошта ({escape(order.city)}, {escape(order.warehouse)})")
    name = escape(f"{order.first_name} {order.last_name}".strip())
    head = [f"<b>🛍 НОВЕ ЗАМОВЛЕННЯ #{order.number}</b>", "",
            f"<b>👤 Клієнт:</b> {name}",
            f"<b>📞 Телефон:</b> {escape(order.phone)}",
            f"<b>🚚 Доставка:</b> {place}",
            f"<b>💳 Оплата:</b> {PAYMENT[order.payment]}"]
    if order.notes:
        head.append(f"<b>📝 Коментар:</b> {escape(order.notes)}")
    blocks = ["\n".join(head) + "\n\n<b>📦 Склад замовлення:</b>"]
    for n, item in enumerate(order.items, 1):
        line = item["price_kop"] * item["quantity"]
        blocks.append(f"<b>{n}. {escape(item['title'])}</b>\n   • Код: <code>{escape(item['code'])}</code> | "
                      f"{item['quantity']} шт × {money(item['price_kop'])} = <b>{money(line)}</b>")
    blocks.append(f"<b>💰 РАЗОМ: {money(order.total_kop)}</b>")

    messages = [blocks[0]]
    for block in blocks[1:]:
        if len(messages[-1]) + len(block) + 2 > MESSAGE_LIMIT:
            messages.append(f"<b>#{order.number}, продовження</b>")
        messages[-1] += "\n\n" + block
    return messages


# ---------------------------------------------------------------- надсилання
async def deliver(order_id: int) -> bool:
    """Надсилає замовлення в чат, якщо його ще не надіслано й цим не зайнятий інший процес."""
    now = now_utc()
    async with session_scope() as session:
        claimed = await session.execute(update(Order).where(
            Order.id == order_id, Order.notified_at.is_(None),
            or_(Order.attempted_at.is_(None), Order.attempted_at <= now - RETRY_EVERY),
        ).values(attempted_at=now, attempts=Order.attempts + 1))
        if claimed.rowcount != 1:
            return False
        order = (await session.scalars(select(Order).where(Order.id == order_id))).one()
        await session.refresh(order)

    error = await _send(order)
    async with session_scope() as session:
        values = {"notify_error": error} if error else {"notified_at": now_utc(), "notify_error": None}
        await session.execute(update(Order).where(Order.id == order_id).values(**values))
    if error and order.attempts >= ALERT_AFTER_ATTEMPTS:
        await _alert_staff(order, error)
    return error is None


async def _send(order: Order) -> str | None:
    from app.tg.dispatcher import get_bot

    chat_id = get_settings().orders_chat
    if chat_id is None:
        return "ORDERS_CHAT_ID не задано"
    try:
        for text in render(order):
            try:
                await get_bot().send_message(chat_id, text)
            except TelegramMigrateToChat as exc:  # групу перетворили на супергрупу — у неї новий ID
                chat_id = exc.migrate_to_chat_id
                log.error("Orders chat moved: set ORDERS_CHAT_ID=%s", chat_id)
                await get_bot().send_message(chat_id, text)
    except TelegramAPIError as exc:
        log.error("Order %s was not delivered to the chat: %s", order.number, exc)
        return f"{exc.__class__.__name__}: {exc}"[:255]
    return None


async def _alert_staff(order: Order, error: str) -> None:
    """Чат замовлень недоступний: черговий (або вся команда) отримує замовлення особисто, один раз."""
    from app.tg.dispatcher import get_bot

    texts = render(order)
    texts[0] = f"⚠️ <b>Чат замовлень недоступний</b> ({escape(error[:120])})\nОбробіть це замовлення вручну.\n\n{texts[0]}"
    async with session_scope() as session:
        staff_ids = [s.tg_user_id for s in await fallback_recipients(session)]
        for n, text in enumerate(texts):
            await notify_staff(get_bot(), session, f"order:{order.number}:undelivered:{n}", staff_ids, text)


async def retry_undelivered() -> int:
    now = now_utc()
    async with session_scope() as session:
        ids = list(await session.scalars(select(Order.id).where(
            Order.notified_at.is_(None), Order.created_at > now - RETRY_FOR,
            or_(and_(Order.attempted_at.is_(None), Order.created_at <= now - FIRST_RETRY_AFTER),
                Order.attempted_at <= now - RETRY_EVERY),
        ).order_by(Order.id)))
    return sum([await deliver(order_id) for order_id in ids])
