"""Спільне для тестів кабінету: браузер із входом і друга, чужа картка."""
from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from datetime import timedelta
from urllib.parse import urlencode

import httpx
from aiogram.types import User

from app.clock import now_utc
from app.db.models import CcPatient, CcVisit
from app.db.session import session_scope
from app.main import app
from app.services import cabinet, linking
from app.services.users import upsert_tg_user
from tests.conftest import HEAD, PATIENT, PATIENT2, user

URL = "https://my.example"
SECRET_TITLE = "Не давати пацієнту: службова примітка"


def browser(**headers) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=URL, headers={"X-Cabinet": "1", **headers})


async def signed(uid: int = PATIENT) -> httpx.AsyncClient:
    async with session_scope() as s:
        await upsert_tg_user(s, User(**user(uid)))
        code = await cabinet.create_code(s, uid)
    async with browser() as first:
        assert (await first.post("/api/cabinet/login", json={"code": code})).status_code == 200
        cookies = first.cookies
    client = browser()  # новий: httpx не дає відкрити той самий клієнт удруге
    client.cookies = cookies
    return client


def init_data(uid: int, *, token: str = "42:TEST", age: int = 0) -> str:
    data = {"auth_date": str(int(now_utc().timestamp()) - age), "query_id": "q", "user": json.dumps({"id": uid, "first_name": "Тест"})}
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    check = "\n".join(f"{k}={v}" for k, v in sorted(data.items()))
    return urlencode(data | {"hash": hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()})


def rid() -> str:
    return str(uuid.uuid4())


async def add_card(patient_id: str, tg_id: int, *, first: str = "Софія", birthday: str | None = None, relation: str = "self",
                   hours: float = 30) -> str:
    """Картка з одним візитом через hours годин. Повертає id візиту."""
    start = now_utc() + timedelta(hours=hours)
    async with session_scope() as s:
        await upsert_tg_user(s, User(**user(tg_id)))
        s.add(CcPatient(patient_id=patient_id, firstname=first, lastname="Вигадана", phone="380000000009", code=f"C-{patient_id}",
                        birthday=birthday))
        s.add(CcVisit(visit_id=f"v-{patient_id}", patient_id=patient_id, doctor_name="Окружко Анна Сергіївна", status="PLANNED",
                      start_at=start, end_at=start + timedelta(minutes=30), title=SECRET_TITLE, fingerprint="fp", cabinet="1"))
        await linking.confirm_link(s, patient_id, tg_id, relation=relation, source="manual", staff_tg_id=HEAD)
    return f"v-{patient_id}"


async def stranger() -> str:
    return await add_card("other-1", PATIENT2, first="Чужа")


async def overview(client: httpx.AsyncClient) -> dict:
    res = await client.get("/api/cabinet/overview")
    assert res.status_code == 200, res.text
    return res.json()


async def visit(client: httpx.AsyncClient, visit_id: str = "demo-v1") -> dict:
    return next(v for v in (await overview(client))["visits"] if v["id"] == visit_id)
