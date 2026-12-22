"""API «Замовлень» вебпанелі: список і деталі замовлень магазину. Будь-якому працівникові, лише перегляд."""
from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response

from app.api.panel import COOKIE_PATH, current_staff_id, enabled, etagged
from app.db.session import session_scope
from app.services import panel_orders

router = APIRouter(prefix=f"{COOKIE_PATH}/orders", dependencies=[Depends(enabled)])
Me = Annotated[int, Depends(current_staff_id)]


@router.get("")
async def orders(me: Me, days: Annotated[int, Query()] = 7, q: Annotated[str, Query(max_length=100)] = "",
                 delivery: Annotated[Literal["", "nova_poshta", "pickup"], Query()] = "",
                 page: Annotated[int, Query(ge=0, le=1000)] = 0, if_none_match: Annotated[str, Header()] = "") -> Response:
    if days not in panel_orders.PERIODS:
        raise HTTPException(status_code=400, detail="period")
    async with session_scope() as session:
        data = await panel_orders.listing(session, days, q, delivery, page)
    return etagged(data, if_none_match)


@router.get("/{order_id}")
async def order(order_id: int, me: Me, if_none_match: Annotated[str, Header()] = "") -> Response:
    async with session_scope() as session:
        data = await panel_orders.detail(session, order_id)
    if data is None:
        raise HTTPException(status_code=404, detail="order")
    return etagged(data, if_none_match)
