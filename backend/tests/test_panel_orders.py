# ruff: noqa: F811 — фікстура admin спільна з test_panel_dialogs
"""«Замовлення» у вебпанелі: список за період, пошук, деталі, стан сповіщення в Telegram."""
from __future__ import annotations

from datetime import timedelta

from app.clock import now_utc
from app.db.models import Order
from app.db.session import session_scope
from tests.test_panel_dialogs import admin  # noqa: F401


async def add(number: str, first: str, phone: str, *, days_ago: float = 0, pickup: bool = False, notified: bool = True,
              items: list | None = None) -> int:
    at = now_utc() - timedelta(days=days_ago)
    lines = items or [{"code": "10", "title": "Паста вигадана", "price_kop": 18950, "quantity": 2}]
    async with session_scope() as s:
        order = Order(
            number=number, request_id=number.ljust(64, "0"), first_name=first, last_name="Вигадана", phone=phone,
            city="" if pickup else "Київ", warehouse="" if pickup else "Відділення № 00", notes="Подзвоніть перед відправкою",
            delivery="pickup" if pickup else "nova_poshta", payment="at_clinic" if pickup else "prepayment",
            items=lines, total_kop=sum(i["price_kop"] * i["quantity"] for i in lines), created_at=at,
            notified_at=at if notified else None, attempts=1 if notified else 4,
        )
        s.add(order)
        await s.flush()
        return order.id


async def get(client, path: str = "orders", **params) -> dict:
    res = await client.get(path, params=params)
    assert res.status_code == 200, res.text
    return res.json()


async def test_empty_until_the_shop_switches(env, admin):
    data = await get(admin)
    assert (data["total"], data["ever"], data["rows"]) == (0, 0, [])  # панель пояснить, що магазин ще йде старим шляхом


async def test_list_by_period_search_and_delivery(env, admin):
    await add("BD-100001", "Марія", "+380 97 000 00 01")
    await add("BD-100002", "Олег", "0970000002", pickup=True, days_ago=3)
    await add("BD-100003", "Ірина", "380970000003", days_ago=20)
    data = await get(admin)
    assert [r["number"] for r in data["rows"]] == ["BD-100001", "BD-100002"]  # нові зверху, 20 днів тому — поза 7 днями
    assert (data["ever"], data["sum"]) == (3, 2 * 37900)
    assert data["rows"][0] | {"id": 0, "at": 0} == {
        "id": 0, "number": "BD-100001", "at": 0, "name": "Марія Вигадана", "phone": "+380 97 000 00 01", "total": 37900,
        "delivery": "nova_poshta", "payment": "prepayment", "city": "Київ", "warehouse": "Відділення № 00", "items": 2,
        "telegram": "sent"}
    assert len((await get(admin, days=30))["rows"]) == 3 and len((await get(admin, days=0))["rows"]) == 3
    assert [r["number"] for r in (await get(admin, days=30, delivery="pickup"))["rows"]] == ["BD-100002"]
    for q, number in [("bd-100003", "BD-100003"), ("ірина", "BD-100003"), ("ОЛЕГ", "BD-100002"), ("0970000002", "BD-100002"),
                      ("+380 97 000 00 01", "BD-100001"), ("00 03", "BD-100003")]:
        assert [r["number"] for r in (await get(admin, days=30, q=q))["rows"]] == [number], q
    assert (await get(admin, days=30, q="97"))["total"] == 0  # дві цифри — замало, щоб шукати за телефоном
    assert (await admin.get("orders", params={"days": 365})).json()["detail"] == "period"


async def test_detail_and_telegram_state(env, admin):
    sent = await add("BD-200001", "Марія", "+380970000001")
    retrying = await add("BD-200002", "Олег", "+380970000002", notified=False, days_ago=1)
    failed = await add("BD-200003", "Ірина", "+380970000003", notified=False, days_ago=5)
    one = await get(admin, f"orders/{sent}")
    assert one["lines"] == [{"code": "10", "title": "Паста вигадана", "price": 18950, "quantity": 2}]
    assert one["notes"] == "Подзвоніть перед відправкою" and one["notifiedAt"]
    assert (await get(admin, f"orders/{retrying}"))["telegram"] == "retrying"
    assert (await get(admin, f"orders/{failed}"))["telegram"] == "failed"
    assert (await admin.get("orders/999999")).json()["detail"] == "order"
