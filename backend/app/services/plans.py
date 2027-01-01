"""План лікування: чернетка куратора, погодження лікаря й опубліковані версії.

Пацієнт бачить лише опубліковану версію: це незмінний знімок (treatment_plan_versions). Чернетку можна правити далі,
на опубліковане це не впливає.
Основа чернетки — план із ClinicCards (services/plan_source.py): ClinicCards лишається джерелом істини, сюди роботи копіюємо
й правимо тільки копію. Work.cc пам'ятає, що стояло в ClinicCards, тож видно, де ми відійшли від джерела й що там змінилося. Будь-яка правка скасовує погодження: лікар погоджує саме той текст, який піде пацієнтові.
Ціни — лише там, де лікар може їх назвати: у решті етапів роботи є, а сум немає (Stage.cost), і вони нікуди звідси не йдуть.
План із межею (Body.cap, лікування в наркозі) — обіцянка «не більше ніж»: нова версія дорожчою за опубліковану не буває.
Вимкнено, доки немає рішення юриста щодо медичних даних (PLANS_ENABLED).
"""
from __future__ import annotations

from collections import Counter
from datetime import date
from typing import Annotated, Any, Literal

from aiogram import Bot
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.config import get_settings
from app.db.models import CcPatient, PatientLink, Staff, TgUser, TreatmentPlan, TreatmentPlanVersion
from app.services import cabinet, consents, panel_audit
from app.services.notify import send_to_patient
from app.services.panel_state import _ms
from app.tg import texts

MAX_STAGES, MAX_WORKS, MAX_SUM = 20, 80, 100_000_000  # сума — у копійках, до 1 млн грн
TEEN = 14


class Refused(Exception):
    """Дію не виконано: причина — для панелі (detail)."""


def enabled() -> bool:
    s = get_settings()
    return s.plans_enabled and bool(s.cabinet_base)


# ---------------------------------------------------------------- зміст
def _text(limit: int, minimum: int = 0):
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=minimum, max_length=limit)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


CcId = Annotated[str, StringConstraints(pattern=r"^\d{1,20}$")]
Price = Annotated[int, Field(ge=0, le=MAX_SUM)]


class WorkFields(_Strict):
    name: _text(160, 1)
    tooth: _text(24) = ""
    qty: Annotated[int, Field(ge=1, le=99)] = 1
    price: Price  # за одиницю, у копійках
    discount: Annotated[int, Field(ge=0, le=100)] = 0  # відсотки


class Source(WorkFields):
    """Робота, як вона стояла в ClinicCards під час останньої звірки. ids — її позиції там."""
    ids: Annotated[list[CcId], Field(min_length=1, max_length=500)]


class Work(WorkFields):
    price: Price | None = None  # None — лише в етапі, де вартості не показуємо
    cc: Source | None = None  # None — дописали в нас

    @property
    def total(self) -> int:
        assert self.price is not None
        return (self.price * self.qty * (100 - self.discount) + 50) // 100


class Stage(_Strict):
    name: _text(120, 1)
    state: Literal["done", "now", "next"] = "next"
    text: _text(600) = ""
    time: _text(80) = ""
    optional: bool = False  # «за потреби»: діє, доки етап попереду
    cost: Literal["shown", "later", "visits"] = "shown"  # later — визначимо пізніше, visits — кожен візит оплачують окремо
    later: _text(200) = ""  # чому суми ще немає; діє, лише коли її не показуємо
    works: Annotated[list[Work], Field(max_length=MAX_WORKS)] = []
    cc: CcId | None = None  # етап у ClinicCards

    @model_validator(mode="after")
    def priced(self) -> Stage:
        if self.cost == "shown" and any(w.price is None for w in self.works):
            raise ValueError("у роботи немає ціни")
        return self

    @property
    def total(self) -> int | None:
        return sum(w.total for w in self.works) if self.works and self.cost == "shown" else None

    @property
    def maybe(self) -> bool:
        return self.optional and self.state == "next"


def _day(value: str) -> str:
    return date.fromisoformat(value).isoformat()


Day = Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}$"), AfterValidator(_day)]  # рядком: зміст лежить у JSON


class Body(_Strict):
    title: _text(120, 1)
    doctor: _text(128) = ""
    curator: _text(128) = ""
    cap: bool = False  # «не більше ніж»: сума всього плану для пацієнта не зросте
    basis: Literal["consult", "council"] | None = None  # план складено після консультації чи консиліуму
    basis_on: Day | None = None
    stages: Annotated[list[Stage], Field(max_length=MAX_STAGES)] = []
    skipped: Annotated[list[CcId], Field(max_length=2000)] = []  # позиції ClinicCards, які вирішили не показувати пацієнтові

    @model_validator(mode="after")
    def one_current(self) -> Body:
        if sum(s.state == "now" for s in self.stages) > 1:
            raise ValueError("поточний етап може бути лише один")
        return self


def visible(body: Body) -> dict[str, Any]:
    """Те, що читає пацієнт: без зв'язку з ClinicCards і без цін, яких не показуємо. Лише це погоджує лікар і порівнюємо між версіями."""
    out = body.model_dump(exclude={"skipped": True, "stages": {"__all__": {"cc": True, "works": {"__all__": {"cc"}}}}})
    for stage, row in zip(body.stages, out["stages"], strict=True):
        row["optional"] = stage.maybe
        if stage.cost != "shown":
            for work in row["works"]:
                work["price"], work["discount"] = None, 0
    return out


def summary(body: Body) -> dict[str, Any]:
    """Суми рахує сервер: на екрані, у PDF і в панелі вони однакові. done — вже виконане, ahead — орієнтовно попереду."""
    def add(stages: list[Stage]) -> int | None:
        totals = [s.total for s in stages if s.total is not None]
        return sum(totals) if totals else None

    return {"total": add(body.stages), "done": add([s for s in body.stages if s.state == "done"]),
            "ahead": add([s for s in body.stages if s.state != "done"]), "stages": [s.total for s in body.stages],
            "without": [i for i, s in enumerate(body.stages, 1) if s.total is None and s.state != "done"]}


def _keyed(stages: list[Stage]) -> dict[tuple, Stage]:
    """Той самий етап у двох версіях: за номером у ClinicCards, інакше за назвою. Номер у плані зсувається, коли додають новий,
    а назви повторюються («Огляд», «Огляд»), тож рахуємо ще й котрий він із таких."""
    seen: Counter = Counter()
    out = {}
    for s in stages:
        key = s.cc or s.name
        out[(key, seen[key])] = s
        seen[key] += 1
    return out


def changes(old: Body, new: Body) -> list[dict[str, Any]]:
    """Що змінилося проти попередньої версії."""
    before, after = _keyed(old.stages), _keyed(new.stages)
    works = {id(s): row["works"] for b in (old, new) for s, row in zip(b.stages, visible(b)["stages"], strict=True)}
    out: list[dict[str, Any]] = []
    for i, (key, s) in enumerate(after.items(), 1):
        was = before.get(key)
        if was is None:
            out.append({"kind": "added", "stage": i, "name": s.name})
        elif was.total != s.total:
            out.append({"kind": "sum", "stage": i, "name": s.name, "was": was.total, "now": s.total, "cost": s.cost})
        elif (was.name, was.text, was.time, was.later, was.cost) != (s.name, s.text, s.time, s.later, s.cost) or works[id(was)] != works[id(s)]:
            out.append({"kind": "text", "stage": i, "name": s.name})
        elif was.state != s.state:
            out.append({"kind": "state", "stage": i, "name": s.name, "state": s.state})
        elif was.maybe != s.maybe:
            out.append({"kind": "optional", "stage": i, "name": s.name, "optional": s.maybe})
    return out + [{"kind": "removed", "name": s.name} for key, s in before.items() if key not in after]


# ---------------------------------------------------------------- панель
def status(p: TreatmentPlan) -> str:
    if p.approved_at:
        return "approved"
    if p.submitted_at:
        return "waiting"
    if p.hidden_at:
        return "hidden"
    if p.published:
        return "published" if p.published_rev == p.rev else "changed"
    return "draft"


def _row(p: TreatmentPlan) -> dict[str, Any]:
    return {"id": p.id, "title": p.body["title"], "status": status(p), "version": p.published, "updatedAt": _ms(p.updated_at)}


async def for_panel(session: AsyncSession, patient_id: str) -> list[dict[str, Any]]:
    return [_row(p) for p in await session.scalars(
        select(TreatmentPlan).where(TreatmentPlan.patient_id == patient_id).order_by(TreatmentPlan.id.desc()))]


async def get(session: AsyncSession, patient_id: str, plan_id: int, *, lock: bool = False) -> TreatmentPlan:
    query = select(TreatmentPlan).where(TreatmentPlan.id == plan_id, TreatmentPlan.patient_id == patient_id)
    plan = await session.scalar(query.with_for_update() if lock else query)
    if plan is None:
        raise Refused("plan")
    return plan


async def details(session: AsyncSession, p: TreatmentPlan) -> dict[str, Any]:
    body, last = Body.model_validate(p.body), await _version(session, p)
    names = {s.id: s.signature for s in await session.scalars(select(Staff))}
    return _row(p) | {
        "rev": p.rev, "body": body.model_dump(), "summary": summary(body), "updatedBy": names.get(p.updated_by),
        "approved": {"doctor": p.approved_doctor, "at": _ms(p.approved_at), "by": names.get(p.approved_by)} if p.approved_at else None,
        "changes": changes(Body.model_validate(last.body), body) if last else [], "ceiling": ceiling(last),
        "publishedAt": _ms(last.published_at) if last else None, "readers": await readers(session, p.patient_id)}


async def create(session: AsyncSession, patient_id: str, body: Body, actor: Staff) -> TreatmentPlan:
    if await session.get(CcPatient, patient_id) is None:
        raise Refused("patient")
    plan = TreatmentPlan(patient_id=patient_id, body=body.model_dump(), rev=1, updated_by=actor.id)
    session.add(plan)
    await session.flush()
    await panel_audit.track_patient(session, actor.id, patient_id, "plan_save")
    return plan


def _fresh(plan: TreatmentPlan, rev: int) -> None:
    if plan.rev != rev:  # колега зберіг свою версію, поки цю редагували
        raise Refused("edited")


async def save(session: AsyncSession, plan: TreatmentPlan, rev: int, body: Body, actor: Staff) -> None:
    _fresh(plan, rev)
    data = body.model_dump()
    if data == plan.body:
        return
    if visible(body) == visible(Body.model_validate(plan.body)):  # змінилася лише звірка з ClinicCards: погоджений текст той самий
        plan.body = data
        await panel_audit.track_patient(session, actor.id, plan.patient_id, "plan_save")
        return
    plan.body, plan.rev, plan.updated_at, plan.updated_by = data, plan.rev + 1, now_utc(), actor.id
    plan.submitted_at = plan.approved_at = plan.approved_doctor = plan.approved_by = None
    await panel_audit.track_patient(session, actor.id, plan.patient_id, "plan_save")


def ceiling(last: TreatmentPlanVersion | None) -> int | None:
    """Сума, дорожчою за яку нова версія бути не може: її вже пообіцяли пацієнтові."""
    body = Body.model_validate(last.body) if last else None
    return summary(body)["total"] if body and body.cap else None


async def _complete(session: AsyncSession, plan: TreatmentPlan) -> None:
    body = Body.model_validate(plan.body)
    if not body.stages:
        raise Refused("empty")
    if body.cap and any(s.total is None for s in body.stages):  # етап без суми зробив би обіцянку порожньою
        raise Refused("cap_open")
    limit = ceiling(await _version(session, plan))
    if limit is None:
        return
    if not body.cap:
        raise Refused("cap_off")
    if (summary(body)["total"] or 0) > limit:
        raise Refused("cap_over")


async def submit(session: AsyncSession, plan: TreatmentPlan, rev: int, actor: Staff) -> None:
    _fresh(plan, rev)
    await _complete(session, plan)
    plan.submitted_at = plan.submitted_at or now_utc()
    await panel_audit.track_patient(session, actor.id, plan.patient_id, "plan_submit")


async def approve(session: AsyncSession, plan: TreatmentPlan, rev: int, doctor: str, actor: Staff) -> None:
    """Лікар погоджує, куратор записує це: ім'я лікаря побачить і пацієнт."""
    _fresh(plan, rev)
    await _complete(session, plan)
    if plan.published_rev == plan.rev and not plan.hidden_at:
        raise Refused("published")
    plan.approved_at, plan.approved_doctor, plan.approved_by = now_utc(), doctor, actor.id
    await panel_audit.track_patient(session, actor.id, plan.patient_id, "plan_approve")


async def publish(session: AsyncSession, bot: Bot | None, plan: TreatmentPlan, rev: int, actor: Staff) -> int:
    """Повертає, скільком людям пішло сповіщення: без подробиць, лише що план оновлено."""
    _fresh(plan, rev)
    await _complete(session, plan)
    if plan.approved_at is None:
        raise Refused("approve")
    number = (plan.published or 0) + 1
    session.add(TreatmentPlanVersion(plan_id=plan.id, number=number, body=plan.body, approved_doctor=plan.approved_doctor,
                                     approved_at=plan.approved_at, approved_by=plan.approved_by, published_by=actor.id))
    plan.published, plan.published_rev, plan.hidden_at = number, plan.rev, None
    plan.submitted_at = plan.approved_at = plan.approved_doctor = plan.approved_by = None
    await panel_audit.track_patient(session, actor.id, plan.patient_id, "plan_publish")
    tg_ids = [link.tg_user_id for link, patient in await _links(session, plan.patient_id)
              if can_read(link, patient) and await cabinet.allowed(session, link.tg_user_id)]
    await session.commit()  # опубліковано, навіть якщо Telegram не відповість
    if bot is None:
        return 0
    sent = 0
    for tg_id in tg_ids:
        sent += (await send_to_patient(bot, session, tg_id, texts.PLAN_UPDATED, purpose="service")).ok
    return sent


async def hide(session: AsyncSession, plan: TreatmentPlan, actor: Staff) -> None:
    """Прибрати план із кабінету. Версії лишаються; показати знову — опублікувати ще раз, з новим погодженням."""
    if not plan.published or plan.hidden_at:
        return
    plan.hidden_at = now_utc()
    plan.submitted_at = plan.approved_at = plan.approved_doctor = plan.approved_by = None
    await panel_audit.track_patient(session, actor.id, plan.patient_id, "plan_hide")


# ---------------------------------------------------------------- доступ до лікування
async def _links(session: AsyncSession, patient_id: str) -> list[tuple[PatientLink, CcPatient | None]]:
    return list((await session.execute(
        select(PatientLink, CcPatient).join(CcPatient, CcPatient.patient_id == PatientLink.patient_id, isouter=True)
        .where(PatientLink.patient_id == patient_id, PatientLink.status == "confirmed").order_by(PatientLink.id))).tuples())


def refusal(link: PatientLink, patient: CcPatient | None) -> str | None:
    """Чому лікування відкрити не можна. Опікун підлітка 14–17 років — поки юрист не визначить порядок."""
    if reason := cabinet.closed_reason(link, patient):
        return reason
    years = cabinet.age(patient.birthday) if patient else None
    if link.relation == "guardian" and (years is None or years >= TEEN):
        return "teen"
    return None


def can_read(link: PatientLink, patient: CcPatient | None) -> bool:
    return link.care_at is not None and refusal(link, patient) is None


async def readers(session: AsyncSession, patient_id: str) -> list[str]:
    """Хто побачить план у кабінеті, щойно його опублікують."""
    links = [link for link, patient in await _links(session, patient_id)
             if can_read(link, patient) and await cabinet.allowed(session, link.tg_user_id)]
    users = {u.tg_user_id: u.display_name for u in await session.scalars(
        select(TgUser).where(TgUser.tg_user_id.in_([x.tg_user_id for x in links])))}
    return [users.get(x.tg_user_id, "Без імені") for x in links]


async def set_care(session: AsyncSession, patient_id: str, link_id: int, is_open: bool, actor: Staff) -> None:
    """Відкрити людині лікування цієї картки: особу перевірено за документом і згоду на медичні дані отримано. Або закрити."""
    found = next(((link, p) for link, p in await _links(session, patient_id) if link.id == link_id), None)
    if found is None:
        raise Refused("chat")
    link, patient = found
    if is_open == (link.care_at is not None):
        return
    if is_open and (reason := refusal(link, patient)):
        raise Refused(reason)
    link.care_at, link.care_by = (now_utc(), actor.id) if is_open else (None, None)
    await consents.record(session, link.tg_user_id, "medical", is_open, "reception", actor_tg_id=actor.tg_user_id, patient_id=patient_id)
    await panel_audit.track_patient(session, actor.id, patient_id, "care_open" if is_open else "care_close")


# ---------------------------------------------------------------- кабінет
async def _version(session: AsyncSession, plan: TreatmentPlan) -> TreatmentPlanVersion | None:
    if not plan.published:
        return None
    return await session.scalar(select(TreatmentPlanVersion).where(
        TreatmentPlanVersion.plan_id == plan.id, TreatmentPlanVersion.number == plan.published))


async def for_patient(session: AsyncSession, patient_id: str) -> list[dict[str, Any]]:
    """Лише опубліковане й лише явно перелічені поля. Імен працівників, чернетки й номера картки тут немає."""
    out = []
    for plan in await session.scalars(select(TreatmentPlan).where(
            TreatmentPlan.patient_id == patient_id, TreatmentPlan.published.is_not(None), TreatmentPlan.hidden_at.is_(None))
            .order_by(TreatmentPlan.id.desc())):
        versions = list(await session.scalars(select(TreatmentPlanVersion).where(
            TreatmentPlanVersion.plan_id == plan.id, TreatmentPlanVersion.number >= plan.published - 1)
            .order_by(TreatmentPlanVersion.number)))
        last, body = versions[-1], Body.model_validate(versions[-1].body)
        shown, sums = visible(body), summary(body)
        out.append({
            "id": plan.id, "version": last.number, "at": _ms(last.published_at), "title": body.title,
            "doctor": body.doctor or None, "curator": body.curator or None, "cap": body.cap, "basis": body.basis, "basisOn": body.basis_on,
            "approvedBy": last.approved_doctor, "approvedAt": _ms(last.approved_at),
            **{k: sums[k] for k in ("total", "done", "ahead", "without")},
            "stages": [{"name": s.name, "state": s.state, "optional": s.maybe, "cost": s.cost,
                        "text": s.text or None, "time": s.time or None, "later": s.later or None, "total": s.total,
                        "works": [{"name": w["name"], "tooth": w["tooth"] or None, "qty": w["qty"], "price": w["price"], "discount": w["discount"],
                                   "total": x.total if s.cost == "shown" else None} for w, x in zip(row["works"], s.works, strict=True)]}
                       for s, row in zip(body.stages, shown["stages"], strict=True)],
            "changes": changes(Body.model_validate(versions[0].body), body) if len(versions) > 1 else []})
    return out
