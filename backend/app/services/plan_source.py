"""План лікування з ClinicCards: заплановані роботи, назви етапів і вже виконане — для редактора в панелі.

ClinicCards — джерело істини, ми — надбудова над ним: тут лише читання. Свої назви, пояснення й ціни кейс-менеджер пише
в нашу копію (services/plans.py), а звірку «що змінилося в ClinicCards» робить панель (panel/src/lib/planSource.js).

API віддає позиції всієї клініки за період, фільтра за пацієнтом немає. Тому читаємо по роках, одразу лишаємо рядки одного
пацієнта й нічого не зберігаємо: чужих медичних даних у нашій базі немає.
"""
from __future__ import annotations

import asyncio
from collections.abc import Iterable
from datetime import date
from typing import Any

from app.clock import local_naive_to_utc, now_utc, today_local
from app.services.cliniccards import ClinicCardsPort
from app.services.cliniccards.schemas import CcPlanIn, CcPlanItemIn
from app.services.panel_state import _ms

FIRST_YEAR = 2022  # раніших позицій у клініки немає; перший шматок усе одно починаємо з 2020-го
PLANNED = ("NEW", "PLANNED_TO_DO")
DOCTOR = "DOCTOR"
# Рік по клініці — до 6 МБ JSON. Два редактори водночас читають по черзі: пам'яті на Render небагато
_one = asyncio.Lock()


def periods(today: date) -> list[tuple[date, date]]:
    """Від найновішого року до найстарішого."""
    return [(date(y if y > FIRST_YEAR else 2020, 1, 1), date(y, 12, 31)) for y in range(today.year, FIRST_YEAR - 1, -1)]


def works(items: Iterable[CcPlanItemIn]) -> list[dict[str, Any]]:
    """Кількість у ClinicCards завжди 1: п'ять оглядів — п'ять однакових рядків. Для людини це одна робота × 5."""
    groups: dict[tuple, list[str]] = {}
    for i in sorted(items, key=lambda x: int(x.plan_item_id)):
        ids = groups.setdefault((i.name, i.tooth, i.price, i.discount), [])
        ids.extend([i.plan_item_id] * i.amount)
    return [{"ids": list(dict.fromkeys(ids)), "name": name, "tooth": tooth, "qty": min(99, len(ids)), "price": price, "discount": discount}
            for (name, tooth, price, discount), ids in groups.items()]


async def _planned(cc: ClinicCardsPort, patient_id: str, spans: list[tuple[date, date]]) -> list[CcPlanItemIn]:
    out: list[CcPlanItemIn] = []
    for start, end in spans:
        for status in PLANNED:
            out += await cc.get_plan_items(status, start, end, patient_id)
    return out


async def _plans(cc: ClinicCardsPort, ids: set[str], spans: list[tuple[date, date]]) -> dict[str, CcPlanIn]:
    out: dict[str, CcPlanIn] = {}
    for start, end in spans:
        out |= {p.plan_id: p for p in await cc.get_plans(start, end, ids)}
        if ids <= out.keys():
            break
    return out


async def load(cc: ClinicCardsPort, patient_id: str, staff: dict[str, tuple[str, str | None]]) -> dict[str, Any]:
    """staff: номер працівника в ClinicCards → (ім'я, роль)."""
    today = today_local()
    spans = periods(today)
    async with _one:
        patient = next(iter(await cc.get_patients_by_ids([patient_id])), None)
        ids = set(patient.plans) if patient else set()
        items, plans = await asyncio.gather(_planned(cc, patient_id, spans), _plans(cc, ids, spans)) if ids else ([], {})
        acts = await cc.get_invoices(patient_id, spans[-1][0], today)
    tree: dict[str, dict[str, list[CcPlanItemIn]]] = {}
    for i in items:
        tree.setdefault(i.plan_id, {}).setdefault(i.stage_id, []).append(i)
    curator = patient.curator if patient else ""
    out = []
    for plan_id in sorted(tree, key=int, reverse=True):
        plan, stages = plans.get(plan_id), tree[plan_id]
        name, role = staff.get(plan.doctor_id or "", ("", None)) if plan else ("", None)
        out.append({
            "id": plan_id, "title": (plan and plan.plan_name) or "План лікування",
            # План міг завести адміністратор: тоді лікар — той, хто веде пацієнта
            "doctor": name if role == DOCTOR else curator,
            "stages": [{"id": sid, "name": (plan and plan.stages.get(sid)) or f"Етап {n}",
                        "at": _ms(local_naive_to_utc(max(i.date_created for i in stages[sid]))), "works": works(stages[sid])}
                       for n, sid in enumerate(sorted(stages, key=int), 1)]})
    done: dict[date, list[CcPlanItemIn]] = {}
    for act in acts:
        done.setdefault(act.date_created.date(), []).extend(act.items)
    return {"at": _ms(now_utc()), "plans": out,
            "done": [{"day": day.isoformat(), "works": works(done[day])} for day in sorted(done, reverse=True) if done[day]]}
