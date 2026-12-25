"""Зміна налаштувань: одна логіка для бота («⚙️ Налаштування») і вебпанелі («Налаштування»).

Значення зберігає services/runtime.py. Тут — правила навколо: які зміни перепитувати, запис у журнал подій,
сповіщення іншим головним, а також що показати на екрані панелі й чому пацієнтові не прийде нагадування.
"""
from __future__ import annotations

import hashlib
import hmac
import time
from dataclasses import dataclass
from typing import Any, Literal

from aiogram import Bot
from sqlalchemy import distinct, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import AppSetting, CcPatient, PatientLink, Staff, TgUser
from app.services import consents, events, reminders, runtime
from app.services.notify import notify_staff
from app.services.panel_state import _ms
from app.services.staff import active_staff
from app.services.support import esc

Via = Literal["bot", "panel"]
TEST_MODE = "patient_send_restricted"
MAILINGS = ("auto_reminders_enabled", "surveys_enabled")
ON, OFF = "увімк.", "вимк."


class Refused(Exception):
    """Зміну не виконано: причина — для панелі (detail)."""


def switches() -> list[str]:
    """Перемикачі, які є сенс показувати. «Кабінет для всіх» — лише коли кабінет підключено (CABINET_URL)."""
    names = ["auto_reminders_enabled", "surveys_enabled", "cliniccards_write_enabled", "phone_autoconfirm_single"]
    return names + (["cabinet_public"] if get_settings().cabinet_base else [])


def needs_confirm(name: str, on: bool) -> bool:
    """Зміна, після якої бот пише всім пацієнтам, змінює ClinicCards чи відкриває дані ширшому колу."""
    if name in MAILINGS:
        return on and not runtime.flag(TEST_MODE)
    return (name, on) in {(TEST_MODE, False), ("cliniccards_write_enabled", True),
                          ("phone_autoconfirm_single", True), ("cabinet_public", True)}


def describe_change(name: str, on: bool) -> str:
    if name == TEST_MODE:
        return "увімкнено тестовий режим" if on else "бот відкрито для всіх пацієнтів"
    return f"{runtime.FLAGS[name]} → {ON if on else OFF}"


async def notify_heads(bot: Bot | None, session: AsyncSession, actor: Staff, text: str) -> None:
    heads = [s.tg_user_id for s in await active_staff(session) if s.is_head and s.id != actor.id]
    await notify_staff(bot, session, f"settings:{time.time_ns()}", heads, f"⚙️ {esc(actor.signature)}: {text}")


async def set_flag(session: AsyncSession, bot: Bot | None, actor: Staff, name: str, on: bool, via: Via) -> bool:
    """Ставить саме це значення, а не «протилежне». False — так уже й було, нічого не змінено."""
    if runtime.flag(name) == on:
        return False
    await runtime.set_flag(session, name, on, actor.tg_user_id)
    events.track(session, "settings.change", staff_id=actor.id, key=name, on=on, via=via)
    await session.commit()  # значення діє одразу, навіть якщо Telegram довго відповідатиме на сповіщення
    await notify_heads(bot, session, actor, describe_change(name, on))
    return True


# ---------------------------------------------------------------- тестувальники
async def set_testers(session: AsyncSession, actor: Staff, tg_ids: list[int], on: bool, via: Via,
                      patient_id: str | None = None) -> int:
    """Додає або прибирає тестувальників. Повертає, скількох змінено: заданих у Render звідси не прибрати."""
    change = runtime.add_tester if on else runtime.remove_tester
    changed = 0
    for tg_id in tg_ids:
        if await change(session, tg_id, actor.tg_user_id):
            events.track(session, "settings.tester", staff_id=actor.id, tg_user_id=tg_id, patient_id=patient_id, on=on, via=via)
            changed += 1
    return changed


def tester_ref(tg_id: int) -> str:
    """Позначка тестувальника для панелі: Telegram ID їй не віддаємо, а назад із позначки його не дізнатися."""
    key = get_settings().bright_bot_token or "local"
    return hmac.new(key.encode(), f"tester:{tg_id}".encode(), hashlib.sha256).hexdigest()[:20]


async def remove_tester(session: AsyncSession, actor: Staff, ref: str) -> None:
    if any(tester_ref(t) == ref for t in runtime.env_testers()):
        raise Refused("render")
    tg_id = next((t for t in runtime.bot_testers() if tester_ref(t) == ref), None)
    if tg_id is None:
        raise Refused("tester")
    await set_testers(session, actor, [tg_id], False, "panel")


async def patient_chats(session: AsyncSession, pid: str) -> list[int]:
    """Чати людини: усі прив'язані до картки або сам чат, якщо картки немає («t…»)."""
    if pid.startswith("t"):
        tg_id = int(pid[1:]) if pid[1:].isdigit() else 0
        return [tg_id] if await session.get(TgUser, tg_id) else []
    return list(await session.scalars(select(PatientLink.tg_user_id).where(
        PatientLink.patient_id == pid, PatientLink.status == "confirmed").order_by(PatientLink.id)))


async def set_patient_tester(session: AsyncSession, actor: Staff, pid: str, on: bool) -> None:
    tg_ids = await patient_chats(session, pid)
    if not tg_ids:
        raise Refused("not_linked")
    if not on and not set(tg_ids) & runtime.bot_testers() and set(tg_ids) & runtime.env_testers():
        raise Refused("render")
    await set_testers(session, actor, tg_ids, on, "panel", patient_id=None if pid.startswith("t") else pid)


# ---------------------------------------------------------------- чому не прийде нагадування
@dataclass
class Reach:
    """Чи надійде автоматичне нагадування. reasons — що заважає; порожньо — нічого."""
    reasons: list[str]
    tester: str | None  # None | some (не всі чати) | bot | render


async def reach(session: AsyncSession, tg_ids: list[int], linked: bool) -> Reach:
    reasons = [] if runtime.flag("auto_reminders_enabled") else ["auto_off"]
    if not linked:
        reasons.append("not_linked")
    # Досить одного чату, який може отримати: другий, напр., чоловіка чи дитини, цьому не заважає
    per_chat = [await _blockers(session, t) for t in tg_ids]
    if per_chat and all(per_chat):
        reasons += list(dict.fromkeys(r for one in per_chat for r in one))
    return Reach(reasons, _tester_state(tg_ids))


async def _blockers(session: AsyncSession, tg_id: int) -> list[str]:
    """Ті самі перевірки, що в notify.may_message, але всі разом: виправити їх треба теж усі."""
    out = []
    if runtime.flag(TEST_MODE) and tg_id not in runtime.testers():
        out.append("not_tester")
    if not await consents.has(session, tg_id, "service"):
        out.append("no_consent")
    user = await session.get(TgUser, tg_id)
    if user is None or user.blocked_at:
        out.append("blocked")
    return out


def _tester_state(tg_ids: list[int]) -> str | None:
    inside = set(tg_ids) & runtime.testers()
    if not inside:
        return None
    if len(inside) < len(set(tg_ids)):
        return "some"
    return "bot" if inside & runtime.bot_testers() else "render"


# ---------------------------------------------------------------- екран панелі
async def overview(session: AsyncSession) -> dict[str, Any]:
    s = get_settings()
    names = {x.tg_user_id: x.signature for x in await session.scalars(select(Staff))}
    rows = {r.key: r for r in await session.scalars(select(AppSetting))}

    def item(name: str) -> dict[str, Any]:
        row = rows.get(name)
        return {"key": name, "on": runtime.flag(name), "confirm": needs_confirm(name, not runtime.flag(name)),
                "changedAt": _ms(row.updated_at) if row else None, "changedBy": names.get(row.updated_by) if row else None}

    linked = await session.scalar(select(func.count(distinct(PatientLink.patient_id))).where(PatientLink.status == "confirmed")) or 0
    return {
        "testMode": item(TEST_MODE),
        "flags": [item(n) for n in switches()],
        "testers": await _testers(session),
        "linked": linked,
        # Кому піде нагадування, щойно його ввімкнуть: візити, що вже потрапили в найближчі години
        "due": {"testers": len(await reminders.due_auto(session, only=runtime.testers())),
                "everyone": len(await reminders.due_auto(session, everyone=True))},
        "leadHours": s.reminder_lead_hours, "sendFrom": s.reminder_send_from, "sendTo": s.reminder_send_to,
    }


async def _testers(session: AsyncSession) -> list[dict[str, Any]]:
    ids = runtime.testers()
    users = {u.tg_user_id: u for u in await session.scalars(select(TgUser).where(TgUser.tg_user_id.in_(ids)))}
    staff = {x.tg_user_id for x in await active_staff(session)}
    cards: dict[int, list[dict[str, str]]] = {}
    for tg_id, p in (await session.execute(
            select(PatientLink.tg_user_id, CcPatient).join(CcPatient, CcPatient.patient_id == PatientLink.patient_id)
            .where(PatientLink.tg_user_id.in_(ids), PatientLink.status == "confirmed").order_by(PatientLink.id))).tuples():
        cards.setdefault(tg_id, []).append({"id": p.patient_id, "name": p.full_name})
    out = [{
        "ref": tester_ref(i), "name": u.display_name if (u := users.get(i)) else None,
        "username": f"@{u.username}" if u and u.username else None, "blocked": bool(u and u.blocked_at),
        "patients": cards.get(i, []), "staff": i in staff, "source": "render" if i in runtime.env_testers() else "bot",
    } for i in ids]
    return sorted(out, key=lambda t: (t["source"], t["name"] is None, (t["name"] or "").casefold(), t["ref"]))
