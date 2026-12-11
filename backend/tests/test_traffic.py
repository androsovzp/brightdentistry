"""Джерела трафіку: мічені посилання, перше відоме джерело, «лише спосіб входу», ручне уточнення, звіт."""
from __future__ import annotations

from sqlalchemy import select

from app.db.models import BotEntry, SupportDialog, TgUser, TrafficSource
from app.db.session import session_scope
from app.services import linking, traffic
from app.tg.callbacks import AdmCb, TrCb
from tests.conftest import ADMIN, HEAD, PATIENT, PATIENT2, cb_update, feed, msg_update


async def _user(uid: int = PATIENT) -> tuple[TgUser, str | None]:
    async with session_scope() as s:
        user = await s.get(TgUser, uid)
        code = (await s.get(TrafficSource, user.source_id)).code if user.source_id else None
        return user, code


async def _entries(uid: int = PATIENT) -> list[tuple[str | None, str]]:
    async with session_scope() as s:
        rows = (await s.execute(select(TrafficSource.code, BotEntry.payload).select_from(BotEntry)
                                .outerjoin(TrafficSource, TrafficSource.id == BotEntry.source_id)
                                .where(BotEntry.tg_user_id == uid).order_by(BotEntry.id))).all()
    return [tuple(r) for r in rows]


def _edits(env) -> list:
    return [r for r in env["tg"].requests if type(r).__name__ == "EditMessageText"]


async def test_first_known_source_is_kept(env):
    await feed(env, msg_update(PATIENT, "/start s_ig_bio"))
    await feed(env, msg_update(PATIENT, "/start s_fb"))
    user, code = await _user()
    assert code == "ig_bio" and user.source_set_by == "link"
    assert await _entries() == [("ig_bio", "s_ig_bio"), ("fb", "s_fb")]  # кожен вхід — у журналі


async def test_start_without_tag_is_unknown_and_entry_only_does_not_attribute(env):
    await feed(env, msg_update(PATIENT, "/start"))
    await feed(env, msg_update(PATIENT, "/start s_qr"))  # QR у клініці — лише спосіб входу
    user, code = await _user()
    assert code is None
    await feed(env, msg_update(PATIENT, "/start s_gmaps"))  # «Невідомо» — не відоме джерело
    _, code = await _user()
    assert code == "gmaps"
    assert await _entries() == [(None, ""), ("qr", "s_qr"), ("gmaps", "s_gmaps")]


async def test_unknown_code_is_logged_without_source(env):
    await feed(env, msg_update(PATIENT, "/start s_nope"))
    _, code = await _user()
    assert code is None and await _entries() == [(None, "s_nope")]


async def test_invite_entry_does_not_store_token(env):
    async with session_scope() as s:
        raw = await linking.create_invite(s, "demo-1", ADMIN)
    await feed(env, msg_update(PATIENT, f"/start {raw}"))
    assert await _entries() == [("invite", "")]


async def test_staff_sets_source_from_dialog_and_link_cannot_override(env):
    await feed(env, msg_update(PATIENT, "/start s_ig_bio"))
    await feed(env, msg_update(PATIENT, "Хочу записатися", message_id=30))
    async with session_scope() as s:
        dialog_id = await s.scalar(select(SupportDialog.id).where(SupportDialog.tg_user_id == PATIENT))
        rec = await traffic.by_code(s, "recommendation")
    await feed(env, cb_update(ADMIN, TrCb(a="pick", d=dialog_id).pack()))
    assert "Instagram — профіль" in _edits(env)[-1].text
    await feed(env, cb_update(ADMIN, TrCb(a="set", d=dialog_id, i=rec.id).pack()))
    user, code = await _user()
    assert code == "recommendation" and user.source_set_by == "staff" and user.source_actor_tg_id == ADMIN
    assert "Рекомендація (вручну)" in _edits(env)[-1].text
    await feed(env, msg_update(PATIENT, "/start s_fb"))
    _, code = await _user()
    assert code == "recommendation"


async def test_report_counts_by_category_and_entries(env):
    await feed(env, msg_update(PATIENT, "/start s_ig_bio"))
    await feed(env, msg_update(PATIENT2, "/start s_qr"))
    async with session_scope() as s:
        rep = await traffic.report(s, 30)
    assert rep.by_category.get("organic") == 1 and rep.by_source["organic"] == [("Instagram — профіль", 1)]
    text = traffic.render_report(rep, 30)
    assert "❔ Невідомо: <b>1</b>" in text and "QR у клініці — 1" in text
    await feed(env, cb_update(HEAD, AdmCb(s="traffic").pack()))
    assert "Джерела трафіку" in _edits(env)[-1].text


async def test_head_creates_tagged_link_admin_cannot(env):
    await feed(env, cb_update(ADMIN, TrCb(a="new").pack()))
    assert not any("Нове мічене" in e.text for e in _edits(env))
    await feed(env, cb_update(HEAD, TrCb(a="new").pack()))
    await feed(env, cb_update(HEAD, TrCb(a="cat", c="paid").pack()))
    await feed(env, msg_update(HEAD, "Meta — Відбілювання, грудень"))
    async with session_scope() as s:
        src = await s.scalar(select(TrafficSource).where(TrafficSource.category == "paid"))
    assert src.label == "Meta — Відбілювання, грудень" and src.code == f"ad{src.id}"
    assert f"https://t.me/bright_test_bot?start=s_{src.code}" in "\n".join(env["tg"].texts(HEAD))
    await feed(env, msg_update(PATIENT, f"/start s_{src.code}"))
    _, code = await _user()
    assert code == src.code


async def test_links_screen_lists_tagged_links(env):
    await feed(env, cb_update(HEAD, TrCb(a="links").pack()))
    text = _edits(env)[-1].text
    assert "https://t.me/bright_test_bot?start=s_qr" in text and "Лише спосіб входу" in text
