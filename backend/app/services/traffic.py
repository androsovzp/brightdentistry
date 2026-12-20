"""Джерела трафіку: мічені посилання на бота, журнал входів, атрибуція й звіт.

Правила (ТЗ від 11.12):
* мічене посилання — t.me/<bot>?start=s_<code>; старт без мітки записуємо як «Невідомо», не «Прямий перехід»;
* джерело залучення користувача — перше відоме: наступні мітки його не перезаписують;
* категорія «entry» (QR у клініці, запрошення бази, посилання від відділу турботи) фіксує лише спосіб входу, джерело не змінює;
* адміністратор може уточнити джерело вручну (рекомендація, направлення лікаря…) — це має пріоритет над міткою.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.db.models import BotEntry, TgUser, TrafficSource

PREFIX = "s_"
CODE_RE = re.compile(r"^[a-z0-9_-]{1,40}$")

CATEGORIES: dict[str, str] = {
    "organic": "🌱 Органіка",
    "paid": "💰 Платна реклама",
    "recommendation": "🗣 Рекомендація",
    "doctor": "🩺 Направлення лікаря",
    "partner": "🤝 Партнери",
    "entry": "🚪 Лише спосіб входу",
}
UNKNOWN = "❔ Невідомо"
ATTRIBUTING = ("organic", "paid", "recommendation", "doctor", "partner")
CODE_PREFIX = {"organic": "o", "paid": "ad", "recommendation": "rec", "doctor": "dr", "partner": "pt", "entry": "e"}

# Початковий довідник: (code, category, label). Довідник поповнюється з адмінки; тут — лише те, чого бракує.
DEFAULT_SOURCES: list[tuple[str, str, str]] = [
    ("ig_bio", "organic", "Instagram — профіль"),
    ("ig_post", "organic", "Instagram — дописи"),
    ("fb", "organic", "Facebook"),
    ("gmaps", "organic", "Google Maps"),
    ("google", "organic", "Google Пошук (через сайт)"),
    ("site", "organic", "Сайт Bright"),
    ("ig_direct", "entry", "Instagram Direct"),
    ("qr", "entry", "QR у клініці"),
    ("base", "entry", "Запрошення активної бази"),
    ("reception", "entry", "Посилання від відділу турботи"),
    ("invite", "entry", "Персональне запрошення (прив'язка картки)"),
    ("recommendation", "recommendation", "Рекомендація"),
    ("doctor_referral", "doctor", "Направлення лікаря"),
]


async def seed_sources(session: AsyncSession) -> None:
    existing = set(await session.scalars(select(TrafficSource.code)))
    for code, category, label in DEFAULT_SOURCES:
        if code not in existing:
            session.add(TrafficSource(code=code, category=category, label=label))
    await session.flush()


def link(bot_username: str, code: str) -> str:
    return f"https://t.me/{bot_username}?start={PREFIX}{code}"


async def by_code(session: AsyncSession, code: str) -> TrafficSource | None:
    return await session.scalar(select(TrafficSource).where(TrafficSource.code == code, TrafficSource.active.is_(True)))


async def record_entry(session: AsyncSession, user: TgUser, payload: str | None = None, *,
                       code: str | None = None) -> TrafficSource | None:
    """Записує вхід у бот. payload — аргумент /start; code — явний код (напр., invite)."""
    payload = (payload or "")[:64]
    if code is None and payload.startswith(PREFIX):
        code = payload[len(PREFIX):]
    source = await by_code(session, code) if code else None
    session.add(BotEntry(tg_user_id=user.tg_user_id, source_id=source.id if source else None, payload=payload))
    if source and source.category in ATTRIBUTING and user.source_id is None:
        user.source_id = source.id
        user.source_set_by = "link"
        user.source_set_at = now_utc()
    await session.flush()
    return source


async def set_manual(session: AsyncSession, user: TgUser, source: TrafficSource, staff_tg_id: int) -> None:
    """Ручне уточнення адміністратором — перезаписує мітку."""
    user.source_id = source.id
    user.source_set_by = "staff"
    user.source_set_at = now_utc()
    user.source_actor_tg_id = staff_tg_id
    await session.flush()


async def create_source(session: AsyncSession, category: str, label: str, staff_tg_id: int) -> TrafficSource:
    if category not in CATEGORIES:
        raise ValueError(category)
    src = TrafficSource(code=f"tmp-{now_utc().timestamp()}", category=category, label=label.strip()[:96],
                        created_by=staff_tg_id)
    session.add(src)
    await session.flush()
    src.code = f"{CODE_PREFIX[category]}{src.id}"
    await session.flush()
    return src


async def manual_choices(session: AsyncSession) -> list[TrafficSource]:
    """Джерела, які адміністратор може обрати вручну: спершу ті, про які дізнаються з розмови."""
    order = {c: n for n, c in enumerate(("recommendation", "doctor", "partner", "paid", "organic"))}
    rows = await session.scalars(select(TrafficSource).where(
        TrafficSource.active.is_(True), TrafficSource.category.in_(ATTRIBUTING)))
    return sorted(rows, key=lambda s: (order[s.category], s.id))


async def source_label(session: AsyncSession, user: TgUser | None) -> str:
    if user is None or user.source_id is None:
        return UNKNOWN
    src = await session.get(TrafficSource, user.source_id)
    if src is None:
        return UNKNOWN
    how = " (вручну)" if user.source_set_by == "staff" else ""
    return f"{CATEGORIES.get(src.category, src.category)} · {src.label}{how}"


@dataclass
class Report:
    since: datetime | None
    new_users: int = 0
    by_category: dict[str, int] = field(default_factory=dict)  # "" — невідомо
    by_source: dict[str, list[tuple[str, int]]] = field(default_factory=dict)  # category → [(label, n)]
    entries: list[tuple[str, int]] = field(default_factory=list)  # (спосіб входу, унікальних людей)


async def report(session: AsyncSession, days: int) -> Report:
    since = now_utc() - timedelta(days=days) if days else None
    rep = Report(since=since)
    q = (select(TrafficSource.category, TrafficSource.label, func.count(TgUser.tg_user_id))
         .select_from(TgUser).outerjoin(TrafficSource, TrafficSource.id == TgUser.source_id)
         .group_by(TrafficSource.category, TrafficSource.label))
    if since:
        q = q.where(TgUser.started_at >= since)
    for category, label, n in (await session.execute(q)).all():
        rep.new_users += n
        key = category or ""
        rep.by_category[key] = rep.by_category.get(key, 0) + n
        if category:
            rep.by_source.setdefault(category, []).append((label, n))
    for items in rep.by_source.values():
        items.sort(key=lambda x: -x[1])
    eq = (select(TrafficSource.label, func.count(func.distinct(BotEntry.tg_user_id)))
          .select_from(BotEntry).outerjoin(TrafficSource, TrafficSource.id == BotEntry.source_id)
          .group_by(TrafficSource.label))
    if since:
        eq = eq.where(BotEntry.created_at >= since)
    rep.entries = sorted(((label or "Без мітки", n) for label, n in (await session.execute(eq)).all()), key=lambda x: -x[1])
    return rep


def render_report(rep: Report, days: int) -> str:
    period = "увесь час" if not days else f"{days} дн."
    lines = [f"📈 <b>Джерела трафіку</b> · {period}", "", f"Нові користувачі бота: <b>{rep.new_users}</b>"]
    for cat in ATTRIBUTING:
        n = rep.by_category.get(cat, 0)
        lines.append(f"\n{CATEGORIES[cat]}: <b>{n}</b>")
        for label, k in rep.by_source.get(cat, []):
            lines.append(f"   • {label} — {k}")
    lines.append(f"\n{UNKNOWN}: <b>{rep.by_category.get('', 0) + rep.by_category.get('entry', 0)}</b>")
    if rep.entries:
        lines.append("\n🚪 <b>Способи входу</b> (унікальні люди за період)")
        lines += [f"   • {label} — {n}" for label, n in rep.entries]
    return "\n".join(lines)
