"""⭐ Анкета після конкретного прийому + аналітика CSAT/NPS."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta

from aiogram import Bot
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup
from sqlalchemy import and_, exists, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import fmt_date, now_local, now_utc, to_local
from app.config import get_settings
from app.db.helpers import insert_ignore
from app.db.models import AppSetting, CcVisit, PatientLink, Survey
from app.services.notify import pilot_blocked, pilot_links, send_to_patient
from app.tg import texts
from app.tg.callbacks import SurveyCb


def invite_kb(sid: int) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=texts.BTN_SURVEY, callback_data=SurveyCb(s=sid, a="start").pack())]])


async def recipient(session: AsyncSession, patient_id: str) -> int | None:
    """Одне запрошення на візит: власник картки, інакше перший опікун."""
    links = (await session.scalars(select(PatientLink).where(
        PatientLink.patient_id == patient_id, PatientLink.status == "confirmed").order_by(PatientLink.id))).all()
    own = [link for link in links if link.relation == "self"]
    chosen = (own or links or [None])[0]
    return chosen.tg_user_id if chosen else None


async def invite(session: AsyncSession, bot: Bot, visit: CcVisit) -> tuple[Survey | None, str | None]:
    tg_id = await recipient(session, visit.patient_id)
    if tg_id is None:
        return None, "Пацієнт не підключив бота"
    if blocked := pilot_blocked(tg_id):  # без рядка в БД, щоб не зіпсувати статистику й не заблокувати анкету після пілоту
        return None, blocked
    sid = await insert_ignore(session, Survey, {
        "visit_id": visit.visit_id, "patient_id": visit.patient_id, "doctor_id": visit.doctor_id,
        "doctor_name": visit.doctor_name, "visit_start_at": visit.start_at, "tg_user_id": tg_id,
        "invite_error": "Надсилання перервалося: невідомо, чи дійшло",  # лишиться, якщо сервер зупиниться посередині
    }, ["visit_id"])
    await session.commit()  # збій далі не скасує рядок, тож друге запрошення не піде
    if sid is None:
        return None, "Запрошення на цей візит уже надсилали"
    result = await send_to_patient(bot, session, tg_id, texts.SURVEY_INVITE.format(date=fmt_date(visit.start_at)),
                                   invite_kb(sid), purpose="service")
    values = {"invited_at": now_utc(), "tg_message_id": result.message_id, "invite_error": None} if result.ok else {"invite_error": result.error}
    await session.execute(update(Survey).where(Survey.id == sid).values(**values))
    await session.commit()
    survey = await session.get(Survey, sid)
    return survey, None if result.ok else result.error


async def due(session: AsyncSession) -> list[CcVisit]:
    """VISITED, минула затримка, анкети ще немає, картку прив'язано. Того ж дня (за Києвом), а якщо не встигли
    (візит закінчився чи його закрили в ClinicCards пізно) — наступного дня зранку."""
    s = get_settings()
    now = now_utc()
    local_now = now_local()
    if local_now.time() >= s.survey_until:
        return []
    day_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    has_survey = exists().where(Survey.visit_id == CcVisit.visit_id)
    linked = exists().where(and_(PatientLink.patient_id == CcVisit.patient_id, PatientLink.status == "confirmed", pilot_links()))
    when = CcVisit.start_at >= day_start
    if local_now.time() >= s.survey_morning:
        yesterday = CcVisit.start_at >= day_start - timedelta(days=1)
        # Анкети щойно ввімкнули чи бот щойно відкрили для всіх: за візити до цього нікому не пишемо
        since = await session.scalar(select(func.max(AppSetting.updated_at)).where(
            AppSetting.key.in_(("surveys_enabled", "patient_send_restricted"))))
        when = or_(when, and_(yesterday, CcVisit.end_at >= since) if since else yesterday)
    rows = await session.scalars(select(CcVisit).where(
        CcVisit.status == "VISITED", CcVisit.missing_since.is_(None),
        CcVisit.end_at <= now - timedelta(minutes=s.survey_delay_min), when, ~has_survey, linked))
    return list(rows)


# ---------------------------------------------------------------- звіт
PERIODS = {"all": "Усі", "today": "Сьогодні", "7": "7 днів", "30": "30 днів"}


def period_start(code: str) -> datetime | None:
    if code == "all":
        return None
    start = now_local().replace(hour=0, minute=0, second=0, microsecond=0)
    if code == "7":
        start -= timedelta(days=6)
    elif code == "30":
        start -= timedelta(days=29)
    return start


def csat_pct(values: list[int]) -> float | None:
    return round(100 * sum(1 for v in values if v >= 4) / len(values), 1) if values else None


def nps(values: list[int]) -> float | None:
    if not values:
        return None
    promoters = sum(1 for v in values if v >= 9)
    detractors = sum(1 for v in values if v <= 6)
    return round(100 * (promoters - detractors) / len(values), 1)


@dataclass
class Report:
    count: int = 0
    csat: float | None = None
    csat_avg: float | None = None
    nps: float | None = None
    by_doctor: list[tuple[str, int, float | None, float | None]] = field(default_factory=list)
    comments: list[Survey] = field(default_factory=list)
    items: list[Survey] = field(default_factory=list)  # усі заповнені анкети (нові зверху)


async def build_report(session: AsyncSession, doctor: str = "", visit_period: str = "all", answer_period: str = "all") -> Report:
    conds = [Survey.completed_at.is_not(None)]
    if doctor:
        conds.append(Survey.doctor_name == doctor)
    vs, as_ = period_start(visit_period), period_start(answer_period)
    if vs:
        conds.append(Survey.visit_start_at >= vs)
    if as_:
        conds.append(Survey.completed_at >= as_)
    rows = list(await session.scalars(select(Survey).where(*conds).order_by(Survey.completed_at.desc())))
    rep = Report(count=len(rows), items=rows)
    cs = [r.csat for r in rows if r.csat is not None]
    ns = [r.nps for r in rows if r.nps is not None]
    rep.csat, rep.nps = csat_pct(cs), nps(ns)
    rep.csat_avg = round(sum(cs) / len(cs), 2) if cs else None
    by: dict[str, list[Survey]] = {}
    for r in rows:
        by.setdefault(r.doctor_name or "—", []).append(r)
    rep.by_doctor = sorted(
        ((name, len(items), csat_pct([i.csat for i in items if i.csat is not None]),
          nps([i.nps for i in items if i.nps is not None])) for name, items in by.items()),
        key=lambda t: -t[1])
    rep.comments = [r for r in rows if r.csat_comment or r.nps_comment]
    return rep


async def doctor_names(session: AsyncSession) -> list[str]:
    rows = await session.scalars(select(Survey.doctor_name).where(Survey.completed_at.is_not(None)).distinct())
    return sorted(n for n in rows if n)


def visit_day(survey: Survey) -> str:
    return to_local(survey.visit_start_at).strftime("%d.%m")
