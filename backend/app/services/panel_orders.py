"""«Замовлення» у вебпанелі: замовлення магазину, які прийшли через бекенд (services/orders.py). Лише перегляд.

Статусів замовлення поки немає: їх ще треба погодити з клінікою. Видно, чи дійшло сповіщення в групу замовлень.
Пошук — у Python, а не в SQL: SQLite не порівнює кирилицю без урахування регістру, а замовлень небагато.
"""
from __future__ import annotations

import re
from datetime import timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_local, now_utc
from app.db.models import Order
from app.services.orders import RETRY_FOR
from app.services.panel_state import _ms

PERIODS = (7, 30, 0)  # 0 — увесь час
PAGE = 50


def _digits(value: str) -> str:
    return re.sub(r"\D", "", value)


def _matches(order: Order, q: str) -> bool:
    """BD-123456, ім'я чи прізвище, телефон у будь-якому записі: 097…, 38097…, +380 97…"""
    needle = q.casefold().strip()
    if not needle:
        return True
    if needle in order.number.casefold() or needle in f"{order.first_name} {order.last_name}".casefold():
        return True
    d = _digits(needle)
    d = d[3:] if d.startswith("380") else d[1:] if d.startswith("0") else d
    return len(d) >= 3 and d in _digits(order.phone)


def telegram_state(order: Order) -> str:
    """sent — сповіщення в групі; retrying — бот ще пробує (3 дні); failed — спроби закінчилися."""
    if order.notified_at:
        return "sent"
    return "retrying" if order.created_at > now_utc() - RETRY_FOR else "failed"


def _row(o: Order) -> dict[str, Any]:
    return {
        "id": o.id, "number": o.number, "at": _ms(o.created_at), "name": f"{o.first_name} {o.last_name}".strip(),
        "phone": o.phone, "total": o.total_kop, "delivery": o.delivery, "payment": o.payment,
        "city": o.city, "warehouse": o.warehouse, "items": sum(i["quantity"] for i in o.items),
        "telegram": telegram_state(o),
    }


async def listing(session: AsyncSession, days: int, q: str, delivery: str, page: int) -> dict[str, Any]:
    conds = []
    if days:
        conds.append(Order.created_at >= now_local().replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=days - 1))
    if delivery:
        conds.append(Order.delivery == delivery)
    found = [o for o in await session.scalars(select(Order).where(*conds).order_by(Order.created_at.desc(), Order.id.desc()))
             if _matches(o, q)]
    return {
        "days": days, "q": q, "delivery": delivery, "page": page, "pageSize": PAGE, "total": len(found),
        # Замовлень у базі ще немає зовсім — магазин надсилає їх старим шляхом, панель пояснить це
        "ever": await session.scalar(select(func.count()).select_from(Order)) or 0,
        "sum": sum(o.total_kop for o in found),
        "rows": [_row(o) for o in found[page * PAGE:(page + 1) * PAGE]],
    }


async def detail(session: AsyncSession, order_id: int) -> dict[str, Any] | None:
    o = await session.get(Order, order_id)
    if o is None:
        return None
    return {
        **_row(o), "notes": o.notes, "notifiedAt": _ms(o.notified_at), "attempts": o.attempts,
        "lines": [{"code": i["code"], "title": i["title"], "price": i["price_kop"], "quantity": i["quantity"]} for i in o.items],
    }
