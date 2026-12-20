"""Замовлення магазину: доступ за секретом, збереження до надсилання, повтори без дублів і без втрат."""
from __future__ import annotations

from datetime import timedelta

import httpx
import pytest
from sqlalchemy import select

from app.config import get_settings
from app.db.models import Order, TgUser
from app.db.session import session_scope
from app.main import app
from app.services import orders
from tests.conftest import ADMIN, HEAD, feed, msg_update, user

SECRET = "site-secret"
CHAT = -5000000001


def order_json(**extra) -> dict:
    return {"request_id": "a" * 64, "delivery": "nova_poshta", "payment": "prepayment",
            "customer": {"first_name": "Олена", "last_name": "<b>К</b>", "phone": "+380971234567",
                         "city": "Київ", "warehouse": "Відділення №15"},
            "items": [{"code": "0010", "title": "Паста BioRepair", "price": 250, "quantity": 2},
                      {"code": "77", "title": "Флос", "price": 99.5, "quantity": 1}], **extra}


async def post(body: dict, secret: str | None = SECRET) -> httpx.Response:
    headers = {"Authorization": f"Bearer {secret}".encode()} if secret is not None else {}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://bot") as client:
        return await client.post("/api/orders", json=body, headers=headers)


async def all_orders() -> list[Order]:
    async with session_scope() as s:
        return list(await s.scalars(select(Order).order_by(Order.id)))


@pytest.fixture(autouse=True)
def configured(env, monkeypatch):
    monkeypatch.setenv("SITE_API_SECRET", SECRET)
    monkeypatch.setenv("ORDERS_CHAT_ID", str(CHAT))
    get_settings.cache_clear()


async def test_order_is_saved_and_sent_once(env):
    first = await post(order_json())
    again = await post(order_json())
    assert first.status_code == again.status_code == 200
    assert first.json()["number"] == again.json()["number"]
    [order] = await all_orders()
    assert order.total_kop == 59950 and order.notified_at is not None
    [text] = env["tg"].texts(CHAT)
    assert order.number in text and "599,50 грн" in text and "500 грн" in text
    assert "&lt;b&gt;К&lt;/b&gt;" in text and "Відділення №15" in text


@pytest.mark.parametrize("secret", [None, "", "wrong", "секрет"])
async def test_wrong_secret_is_rejected(env, secret):
    assert (await post(order_json(), secret)).status_code == 401
    assert await all_orders() == [] and env["tg"].sent(CHAT) == []


@pytest.mark.parametrize("name", ["SITE_API_SECRET", "ORDERS_CHAT_ID"])
async def test_not_configured(env, monkeypatch, name):
    monkeypatch.setenv(name, "")
    get_settings.cache_clear()
    assert (await post(order_json(), "")).status_code == 503
    assert await all_orders() == []


@pytest.mark.parametrize("bad", [
    {"items": []},
    {"items": [{"code": "1", "title": "x", "price": 10, "quantity": 0}]},
    {"items": [{"code": "1", "title": "x", "price": -10, "quantity": 1}]},
    {"payment": "at_clinic"},
    {"customer": {"first_name": "Олена", "phone": "+380971234567"}},
    {"request_id": "short"},
])
async def test_invalid_order(env, bad):
    assert (await post(order_json(**bad))).status_code == 422
    assert await all_orders() == []


async def test_failed_delivery_is_retried_and_staff_is_alerted(env, frozen_time):
    env["tg"].forbidden.add(CHAT)
    assert (await post(order_json())).status_code == 200  # покупець не залежить від Telegram
    [order] = await all_orders()
    assert order.notified_at is None and order.notify_error

    assert await orders.retry_undelivered() == 0  # ще зарано: повторної спроби немає
    assert (await all_orders())[0].attempts == 1
    for _ in range(4):
        frozen_time.shift(timedelta(minutes=3))
        await orders.retry_undelivered()
    alerts = [t for t in env["tg"].texts(ADMIN) if order.number in t]
    assert len(alerts) == 1 and "+380971234567" in alerts[0]  # черговий, один раз
    assert not any(order.number in t for t in env["tg"].texts(HEAD))

    env["tg"].forbidden.clear()
    env["tg"].clear()
    frozen_time.shift(timedelta(minutes=3))
    assert await orders.retry_undelivered() == 1
    frozen_time.shift(timedelta(minutes=3))
    assert await orders.retry_undelivered() == 0
    assert len(env["tg"].sent(CHAT)) == 1


async def test_saved_but_never_attempted_order_is_picked_up(env, frozen_time, monkeypatch):
    async def stopped(_order_id):  # процес зупинився одразу після відповіді сайту
        return False

    with monkeypatch.context() as m:
        m.setattr(orders, "deliver", stopped)
        await post(order_json())
    frozen_time.shift(timedelta(minutes=1))
    assert await orders.retry_undelivered() == 1


async def test_long_order_is_split(env):
    items = [{"code": str(n), "title": "Д" * 290, "price": 100, "quantity": 1} for n in range(40)]
    assert (await post(order_json(items=items))).status_code == 200
    texts = env["tg"].texts(CHAT)
    assert len(texts) > 1 and all(len(t) <= 4096 for t in texts)
    assert sum(t.count("Код:") for t in texts) == 40 and "РАЗОМ: 4000 грн" in texts[-1]


async def test_group_chat_does_not_affect_patients(env):
    """Бот у групі замовлень: мовчить на повідомлення, а вилучення з групи не позначає людину як таку, що заблокувала бота."""
    await feed(env, msg_update(ADMIN, "/start"))
    env["tg"].clear()
    group = {"id": CHAT, "type": "group", "title": "Замовлення"}
    for text in ("/start", "/menu", "привіт"):
        await feed(env, msg_update(ADMIN, text, chat=group))
    assert env["tg"].sent() == []
    bot_user = {"id": 42, "is_bot": True, "first_name": "Bright"}
    await feed(env, {"update_id": 999_001, "my_chat_member": {
        "chat": group, "from": user(ADMIN), "date": 1,
        "old_chat_member": {"status": "member", "user": bot_user},
        "new_chat_member": {"status": "kicked", "user": bot_user, "until_date": 0}}})
    async with session_scope() as s:
        assert (await s.get(TgUser, ADMIN)).blocked_at is None
