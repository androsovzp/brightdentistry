"""POST /api/orders — замовлення з магазину. Викликає лише серверна функція сайту зі спільним секретом."""
from __future__ import annotations

import hmac
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.config import get_settings
from app.db.session import session_scope
from app.services import orders

router = APIRouter(prefix="/api")


def _text(max_length: int, min_length: int = 0):
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=min_length, max_length=max_length)]


class ItemIn(BaseModel):
    code: _text(64, 1)
    title: _text(300, 1)
    price: Annotated[Decimal, Field(ge=0, le=1_000_000, decimal_places=2)]
    quantity: Annotated[int, Field(ge=1, le=99)]


class CustomerIn(BaseModel):
    first_name: _text(100, 1)
    last_name: _text(100) = ""
    phone: _text(32, 5)
    city: _text(120) = ""
    warehouse: _text(200) = ""
    notes: _text(1000) = ""


class OrderIn(BaseModel):
    request_id: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
    customer: CustomerIn
    items: Annotated[list[ItemIn], Field(min_length=1, max_length=100)]
    delivery: Literal["nova_poshta", "pickup"]
    payment: Literal["prepayment", "at_clinic"]

    @model_validator(mode="after")
    def _consistent(self) -> OrderIn:
        if self.payment == "at_clinic" and self.delivery != "pickup":
            raise ValueError("at_clinic payment requires pickup")
        if self.delivery == "nova_poshta" and not (self.customer.city and self.customer.warehouse):
            raise ValueError("nova_poshta requires city and warehouse")
        return self


def require_site(authorization: Annotated[str, Header()] = "") -> None:
    s = get_settings()
    if not s.site_api_secret or s.orders_chat is None:
        raise HTTPException(status_code=503, detail="orders are not configured")
    if not hmac.compare_digest(authorization.encode(), f"Bearer {s.site_api_secret}".encode()):
        raise HTTPException(status_code=401, detail="unauthorized")


@router.post("/orders", dependencies=[Depends(require_site)])
async def create_order(payload: OrderIn, background: BackgroundTasks) -> dict:
    async with session_scope() as session:
        order = await orders.create(session, payload)
    # Замовлення вже в базі: відповідь покупцеві не чекає на Telegram, а невдале надсилання повторить планувальник
    background.add_task(orders.deliver, order.id)
    return {"ok": True, "number": order.number}
