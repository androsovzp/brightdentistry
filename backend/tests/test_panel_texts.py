# ruff: noqa: F811 — фікстури admin і head спільні з test_panel_dialogs
"""«Тексти бота» у вебпанелі: ті самі правила, що й у боті, плюс захист від збереження поверх колеги."""
from __future__ import annotations

from sqlalchemy import select

from app.db.models import Event, Staff, TextOverride
from app.db.session import session_scope
from app.services import texts_store as ts
from app.tg import texts
from tests.conftest import ADMIN
from tests.test_panel_dialogs import admin, head  # noqa: F401


def item(data: dict, key: str) -> dict:
    return next(t for t in data["texts"] if t["key"] == key)


async def listing(client) -> dict:
    res = await client.get("texts")
    assert res.status_code == 200, res.text
    return res.json()


async def save(client, key: str, value: str, base: str | None = None):
    return await client.post(f"texts/{key}", json={"value": value, "base": ts.DEFAULTS[key] if base is None else base})


async def test_only_head_and_text_editors(env, admin, head):
    assert (await admin.get("texts")).status_code == 403
    assert (await save(admin, "GREETING", "Вітаємо")).status_code == 403
    async with session_scope() as s:
        (await s.scalar(select(Staff).where(Staff.tg_user_id == ADMIN))).can_edit_texts = True
    data = await listing(admin)
    assert data["groups"][0] == "start"
    keys = [t["key"] for t in data["texts"]]
    assert "MENU_BUTTON" not in keys and "GREETING" in keys  # кнопку меню бот розпізнає за текстом — не редагується
    about, button, reminder = item(data, "BOT_DESCRIPTION"), item(data, "BTN_BOOK"), item(data, "REMINDER")
    assert (about["kind"], about["limit"], about["changed"], about["changedBy"]) == ("plain", 512, False, None)
    assert item(data, "GREETING")["kind"] == "html"
    assert (button["kind"], button["limit"]) == ("button", ts.BUTTON_LIMIT)
    assert reminder["kind"] == "html" and {p["name"] for p in reminder["placeholders"]} == {"date", "time", "doctor"}


async def test_save_applies_at_once_and_records_who(env, head):
    res = await save(head, "MENU_TITLE", "  <b>Меню</b>\nОберіть розділ  ")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["telegram"] is None  # не опис бота — у Telegram нічого не надсилаємо
    assert body["text"]["value"] == "<b>Меню</b>\nОберіть розділ" and body["text"]["changed"]
    assert body["text"]["changedBy"] and body["text"]["changedAt"]
    assert texts.MENU_TITLE == "<b>Меню</b>\nОберіть розділ"  # бот бере текст у момент надсилання
    async with session_scope() as s:
        assert (await s.get(TextOverride, "MENU_TITLE")).value == "<b>Меню</b>\nОберіть розділ"
        event = await s.scalar(select(Event).where(Event.name == "text.change"))
        assert event.props == {"key": "MENU_TITLE", "action": "save", "via": "panel"} and event.staff_id == head.staff_id
    assert item(await listing(head), "MENU_TITLE")["changed"]


async def test_colleague_change_is_not_overwritten(env, head):
    assert (await save(head, "GREETING", "Перший варіант")).status_code == 200
    late = await save(head, "GREETING", "Другий варіант")  # почали правити ще стандартний текст
    assert (late.status_code, late.json()["detail"]) == (409, "edited")
    assert texts.GREETING == "Перший варіант"
    assert (await save(head, "GREETING", "Другий варіант", base="Перший варіант")).status_code == 200
    stale = await head.post("texts/GREETING/reset", json={"base": "Перший варіант"})
    assert stale.status_code == 409


async def test_rules_match_the_bot(env, head):
    async def why(key: str, value: str) -> str:
        res = await save(head, key, value)
        assert res.status_code == 422, res.text
        return res.json()["detail"]["message"]

    assert "40" in await why("BTN_BOOK", "Дуже довга назва кнопки, яка не вміститься в рядок")
    assert "один рядок" in await why("BTN_BOOK", "Запис\nна прийом")
    assert "{doctr}" in await why("REMINDER", "Візит {date} о {time}, лікар {doctr}")
    assert "не закрито" in await why("MENU_TITLE", "<b>Меню")
    assert "&amp;" in await why("MENU_TITLE", "Ціни & послуги")
    assert "https://" in await why("MENU_TITLE", '<a href="javascript:alert(1)">тут</a>')
    assert await why("GREETING", "   ") == "Текст порожній"
    assert texts.MENU_TITLE == ts.DEFAULTS["MENU_TITLE"]
    # Без підстановки — лише попередження в панелі, зберегти можна (як у боті)
    assert (await save(head, "RM_THANKS_CONFIRM", "Дякуємо, чекаємо на вас {date}")).status_code == 200
    assert (await head.post("texts/MENU_BUTTON", json={"value": "Меню", "base": texts.MENU_BUTTON})).status_code == 404
    assert (await head.post("texts/NOPE", json={"value": "x", "base": "x"})).status_code == 404


async def test_reset_returns_the_standard_text(env, head):
    def pushed() -> list[str]:
        return [r.short_description for r in env["tg"].requests if type(r).__name__ == "SetMyShortDescription"]

    saved = await save(head, "BOT_SHORT_DESCRIPTION", "Bright Dentistry: запис і візити")
    assert saved.status_code == 200 and saved.json()["telegram"] is True
    assert pushed() == ["Bright Dentistry: запис і візити"]  # короткий опис живе в профілі Telegram — оновлено одразу
    res = await head.post("texts/BOT_SHORT_DESCRIPTION/reset", json={"base": "Bright Dentistry: запис і візити"})
    assert res.status_code == 200 and res.json()["telegram"] is True
    assert pushed()[-1] == ts.DEFAULTS["BOT_SHORT_DESCRIPTION"]
    assert res.json()["text"] == {**res.json()["text"], "changed": False, "changedAt": None, "value": ts.DEFAULTS["BOT_SHORT_DESCRIPTION"]}
    assert texts.BOT_SHORT_DESCRIPTION == ts.DEFAULTS["BOT_SHORT_DESCRIPTION"]
    async with session_scope() as s:
        assert await s.get(TextOverride, "BOT_SHORT_DESCRIPTION") is None
        actions = [e.props["action"] for e in await s.scalars(select(Event).where(Event.name == "text.change").order_by(Event.id))]
    assert actions == ["save", "reset"]


def test_html_check_catches_what_telegram_rejects():
    assert ts.html_error("<b>жирний</b>, <i>курсив</i> і <a href=\"https://bright.example\">посилання</a>") is None
    assert ts.html_error("<b><i>x</b></i>") is not None
    assert ts.html_error("<br>") is not None
    assert ts.html_error("1 < 2") is not None
    assert ts.html_error("&nbsp;") is not None
    assert all(ts.html_error(ts.DEFAULTS[k]) is None for k in ts.editable() if not ts.is_plain(k))
