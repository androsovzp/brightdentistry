# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""«Джерела» у вебпанелі: бачать усі, змінюють лише головні; числа без працівників; QR-коди."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import select

from app.config import get_settings
from app.db.models import BotEntry, Event, PatientLink, TgUser, TrafficSource
from app.db.session import session_scope
from tests.conftest import HEAD
from tests.test_panel_dialogs import admin, head  # noqa: F401


def kyiv(month: int, day: int) -> datetime:
    return datetime(2026, month, day, 10, tzinfo=get_settings().tz)


async def listing(client, **params) -> dict:
    res = await client.get("sources", params=params)
    assert res.status_code == 200, res.text
    return res.json()


async def source_id(code: str) -> int:
    async with session_scope() as s:
        return await s.scalar(select(TrafficSource.id).where(TrafficSource.code == code))


def row(data: dict, code: str) -> dict:
    return next(r for r in data["sources"] if r["code"] == code)


async def test_everyone_sees_sources_only_head_changes_them(env, admin, head):
    data = await listing(admin)
    assert data["bot"] == "bright_test_bot"
    ig = row(data, "ig_bio")
    assert ig["link"] == "https://t.me/bright_test_bot?start=s_ig_bio"
    assert row(data, "invite")["system"] is True
    assert row(data, "invite")["link"] is None  # персональне запрошення не роздають

    assert (await admin.post("sources", json={"category": "paid", "label": "Реклама (тест)"})).status_code == 403
    assert (await admin.post(f"sources/{ig['id']}", json={"active": False})).status_code == 403
    res = await head.post("sources", json={"category": "paid", "label": "  Реклама (тест)  "})
    assert res.status_code == 200, res.text
    new = next(r for r in (await listing(head))["sources"] if r["id"] == res.json()["id"])
    assert (new["label"], new["category"], new["active"], new["createdBy"]) == ("Реклама (тест)", "paid", True, "Менеджер Bright")
    assert new["code"].startswith("ad") and new["link"].endswith(f"?start=s_{new['code']}")


async def test_post_needs_panel_header(env, head):
    res = await head.post("sources", json={"category": "paid", "label": "Без заголовка"}, headers={"X-Panel": ""})
    assert res.status_code == 403


async def test_numbers_for_period_skip_staff(env, admin):
    ig = await source_id("ig_bio")
    async with session_scope() as s:
        s.add_all([
            TgUser(tg_user_id=4001, first_name="А", started_at=kyiv(12, 1), source_id=ig),
            TgUser(tg_user_id=4002, first_name="Б", started_at=kyiv(12, 3), source_id=ig),
            TgUser(tg_user_id=4003, first_name="В", started_at=kyiv(9, 1), source_id=ig),  # поза 30 днями
            TgUser(tg_user_id=4004, first_name="Г", started_at=kyiv(12, 2)),  # без джерела
            TgUser(tg_user_id=HEAD, first_name="Головна", started_at=kyiv(12, 2), source_id=ig),  # працівник
            PatientLink(patient_id="p1", tg_user_id=4001, status="confirmed", source="phone"),
            PatientLink(patient_id="p2", tg_user_id=4002, status="pending", source="phone"),
            Event(name="booking.request", at=kyiv(12, 4), tg_user_id=4002, props={"kind": "consult", "via": "chat"}),
            BotEntry(tg_user_id=4001, source_id=ig, created_at=kyiv(12, 1)),
            BotEntry(tg_user_id=4001, source_id=ig, created_at=kyiv(12, 2)),  # той самий — раз
            BotEntry(tg_user_id=4004, source_id=ig, created_at=kyiv(12, 2)),  # зайшов, але джерело вже інше
            BotEntry(tg_user_id=HEAD, source_id=ig, created_at=kyiv(12, 2)),
        ])

    data = await listing(admin)
    assert (data["days"], data["total"], data["unknown"]) == (30, 3, 1)
    ig_row = row(data, "ig_bio")
    assert (ig_row["new"], ig_row["linked"], ig_row["booked"], ig_row["entries"]) == (2, 1, 1, 2)

    every = await listing(admin, days=0)
    assert (every["total"], row(every, "ig_bio")["new"]) == (4, 3)

    for bad in (1, 365, -7):
        res = await admin.get("sources", params={"days": bad})
        assert (res.status_code, res.json()["detail"]) == (400, "period")


async def test_rename_archive_restore(env, head):
    fb = await source_id("fb")
    assert (await head.post(f"sources/{fb}", json={})).status_code == 422
    assert (await head.post(f"sources/{fb}", json={"label": "facebook"})).status_code == 200  # лише регістр своєї ж назви
    res = await head.post(f"sources/{fb}", json={"label": "Сайт Bright"})
    assert (res.status_code, res.json()["detail"]) == (409, "label")
    res = await head.post("sources", json={"category": "organic", "label": "сайт bright"})
    assert (res.status_code, res.json()["detail"]) == (409, "label")

    assert (await head.post(f"sources/{fb}", json={"active": False})).status_code == 200
    archived = row(await listing(head), "fb")
    assert archived["active"] is False
    assert (await head.get(f"sources/{fb}/qr.svg")).status_code == 404  # архівне посилання не записує джерело

    # поки в архіві, назву зайняло нове джерело — повернути зі старою назвою не можна
    assert (await head.post("sources", json={"category": "organic", "label": "facebook"})).status_code == 200
    res = await head.post(f"sources/{fb}", json={"active": True})
    assert (res.status_code, res.json()["detail"]) == (409, "label")
    assert (await head.post(f"sources/{fb}", json={"label": "Facebook (старе)", "active": True})).status_code == 200
    assert row(await listing(head), "fb")["active"] is True

    res = await head.post(f"sources/{await source_id('invite')}", json={"active": False})
    assert (res.status_code, res.json()["detail"]) == (409, "system")
    res = await head.post("sources/99999", json={"label": "Ніщо"})
    assert (res.status_code, res.json()["detail"]) == (404, "source")


async def test_qr_codes(env, admin):
    ig = await source_id("ig_bio")
    svg = await admin.get(f"sources/{ig}/qr.svg")
    assert svg.status_code == 200
    assert svg.headers["content-type"].startswith("image/svg+xml")
    assert svg.text.startswith("<svg") and "sandbox" in svg.headers["content-security-policy"]
    assert "content-disposition" not in svg.headers

    png = await admin.get(f"sources/{ig}/qr.png", params={"download": 1})
    assert png.status_code == 200 and png.headers["content-type"] == "image/png"
    assert png.content.startswith(b"\x89PNG")
    assert png.headers["content-disposition"] == 'attachment; filename="qr-ig_bio.png"'

    assert (await admin.get(f"sources/{await source_id('invite')}/qr.png")).status_code == 404
    assert (await admin.get(f"sources/{ig}/qr.gif")).status_code == 422


async def test_without_telegram_there_are_no_links(env, admin, monkeypatch):
    monkeypatch.setenv("BOT_RUN_MODE", "off")
    get_settings.cache_clear()
    data = await listing(admin)
    assert data["bot"] is None and all(r["link"] is None for r in data["sources"])
    assert (await admin.get(f"sources/{await source_id('ig_bio')}/qr.svg")).status_code == 404
