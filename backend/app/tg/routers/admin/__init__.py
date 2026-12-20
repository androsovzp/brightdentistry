"""Адмінка в Telegram — лише для працівників (staff із БД, заповнюється з BRIGHT_*_IDS)."""
from __future__ import annotations

from aiogram import F, Router

from app.tg.routers.admin import home, messages, panel, patients, reports, schedule, settings, texts_editor, traffic
from app.tg.routers.admin.common import IsStaff

router = Router(name="admin")
router.message.filter(F.chat.type == "private", IsStaff())
router.callback_query.filter(IsStaff())
for sub in (home.router, panel.router, messages.router, patients.router, schedule.router, reports.router, traffic.router,
            settings.router, texts_editor.router):
    router.include_router(sub)
