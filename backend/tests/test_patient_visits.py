"""Візити в картці пацієнта — однаково в боті й панелі: попереду від найближчого, далі минулі від останнього."""
from __future__ import annotations

from datetime import timedelta

from app.clock import fmt_dt_dated, now_utc, to_local
from app.db.models import CcVisit
from app.db.session import session_scope
from app.services import patients
from app.services.cliniccards.schemas import CcPatientIn
from app.tg.callbacks import PatCb
from tests.conftest import ADMIN, cb_update, feed

# год від зараз: далекий (через ~5 міс.), найближчий, поточний (почався годину тому), сьогоднішній минулий, давній, задавній
HOURS = {"far": 24 * 140, "next": 24 * 3, "now": -1, "today": -5, "old": -24 * 10, "gone": -24 * 61}


async def seed() -> None:
    now = now_utc().replace(microsecond=0)
    async with session_scope() as s:
        await patients.upsert_patients(s, [CcPatientIn(patient_id="v1", lastname="Вигадана", firstname="Ірина", phone="380000000011")])
        for vid, h in HOURS.items():
            start = now + timedelta(hours=h)
            s.add(CcVisit(visit_id=vid, patient_id="v1", doctor_id="d1", doctor_name="Вигаданий Лікар", status="PLANNED",
                          start_at=start, end_at=start + timedelta(minutes=30), title="Консультація", fingerprint=f"f-{vid}"))


async def test_bot_lists_nearest_first_then_latest_past(env):
    await seed()
    await feed(env, cb_update(ADMIN, PatCb(a="visits", p="v1").pack()))
    edit = [r for r in env["tg"].requests if type(r).__name__ == "EditMessageText" and r.chat_id == ADMIN][-1]
    labels = [b.text for row in edit.reply_markup.inline_keyboard for b in row if b.text[0] in "🗓🕘"]
    assert [x[0] for x in labels] == ["🗓", "🗓", "🗓", "🕘", "🕘"]  # старших за 60 днів немає
    starts = {vid: now_utc() + timedelta(hours=h) for vid, h in HOURS.items()}
    assert [x.split(" · ")[0][2:] for x in labels] == [
        fmt_dt_dated(starts[v].replace(microsecond=0)) for v in ("now", "next", "far", "today", "old")]
    assert "попереду — від найближчого" in edit.text


def test_year_only_when_not_this_year():
    now = now_utc()
    assert fmt_dt_dated(now).count(".") == 1
    next_year = now + timedelta(days=370)  # не replace(year=…): 29 лютого його немає
    assert fmt_dt_dated(next_year).endswith(to_local(next_year).strftime("%Y %H:%M"))
