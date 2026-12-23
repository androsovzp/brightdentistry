"""Вхід у локальну панель без тестового бота, з вигаданими розмовами: `docker compose exec backend python -m app.dev_login`.
У кабінет пацієнта — та сама команда зі словом `cabinet`.

Працює лише з BOT_RUN_MODE=off. На сервері бот увімкнено, тож там скрипт нічого не видасть.
"""
from __future__ import annotations

import asyncio
import sys

from sqlalchemy import select

from app.config import get_settings
from app.db.models import Staff, SupportDialog
from app.db.session import dispose_engine, session_scope
from app.dev_data import seed, seed_cabinet
from app.services import cabinet, panel
from app.services.staff import active_staff


async def main(where: str = "panel") -> str:
    s = get_settings()
    if s.bot_run_mode != "off":
        raise SystemExit("Бот увімкнено — увійдіть через нього: команди /panel і /cabinet")
    if where == "cabinet":
        if not s.cabinet_base:
            raise SystemExit("CABINET_URL не задано")
        async with session_scope() as session:
            link = cabinet.login_link(await cabinet.create_code(session, await seed_cabinet(session)))
        await dispose_engine()
        return link
    if not s.panel_base:
        raise SystemExit("PANEL_URL не задано")
    async with session_scope() as session:
        staff = next(iter(await active_staff(session)), None)
        if staff is None:
            staff = Staff(tg_user_id=1, signature="Тестовий Адміністратор", role="head", active=True)
            session.add(staff)
            await session.flush()
        if await session.scalar(select(SupportDialog.id).limit(1)) is None:
            await seed(session, staff)
        link = panel.login_link(await panel.create_code(session, staff))
    await dispose_engine()
    return link


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    target = sys.argv[1] if len(sys.argv) > 1 else "panel"
    print(f"Відкрийте протягом 5 хвилин, посилання одноразове:\n{asyncio.run(main(target))}")
