"""Callback-дані кнопок (≤ 64 байти). Префікси короткі навмисно."""
from __future__ import annotations

from aiogram.filters.callback_data import CallbackData


class MenuCb(CallbackData, prefix="m"):
    a: str  # book | care | support | visits | profile | doctors | about | feedback | videos | home


class BookCb(CallbackData, prefix="bk"):
    a: str  # home | docs | doc | kind | how
    i: int = -1  # індекс лікаря в doctors.yaml; -1 — без лікаря (консультація «допоможемо обрати»)
    k: str = ""  # c — консультація | v — запис до лікаря
    m: str = ""  # call | chat


class DoctorCb(CallbackData, prefix="doc"):
    a: str  # list | card | book
    i: int = 0


class ProfileCb(CallbackData, prefix="pf"):
    a: str  # mkt (v: 1 — увімкнути, 0 — вимкнути) | unlink_ask | unlink | notme
    v: str = ""


class RemCb(CallbackData, prefix="rm"):
    r: int
    a: str  # c | r | x | xy | back | call | menu


class SurveyCb(CallbackData, prefix="sv"):
    s: int
    a: str  # start | c | n | skip | back (v — куди: 1 — CSAT, 2 — коментар до CSAT, 3 — NPS)
    v: int = 0


# ---------------- Адмінка
class AdmCb(CallbackData, prefix="a"):
    s: str  # home | msgs | patients | calls | reminders | reports | sync | links | stats | traffic | settings | panel


class QueueCb(CallbackData, prefix="dq"):
    q: str  # new | unassigned | work | mine | closed
    p: int = 0
    st: int = 0  # фільтр за працівником (staff.id)


class DlgCb(CallbackData, prefix="dg"):
    a: str  # open | send | media (take | reply | ho | to | close — лише на старих повідомленнях, тепер DlgActCb)
    d: int  # send: 0 — розмови ще немає, пишемо першими
    x: int = 0


class DlgActCb(CallbackData, prefix="da"):
    """Дія в розмові. Несе те, що людина бачила на екрані: за цей час колега чи пацієнт могли все змінити."""
    a: str  # take | reply | ho | to | close
    d: int
    s: int = 0  # staff.id того, хто вів розмову на екрані; 0 — ніхто або вона закрита
    m: int = 0  # id останнього повідомлення пацієнта на екрані
    x: int = 0  # to: кому передати


class ThreadCb(CallbackData, prefix="th"):
    """Кнопка в гілці групи. s — хто вів розмову, коли кнопку показали; m — останнє повідомлення над нею."""
    a: str  # take | ho | to | back | close | force (взяти й надіслати) | undo (відкликати повідомлення m…x)
    d: int
    s: int = 0
    m: int = 0
    x: int = 0  # to: кому передати


class PatCb(CallbackData, prefix="pt"):
    a: str  # list | card | write | hist | visits | notes | addnote | delnote | tags | tag | pref | prefset
    #        invite | linkchat | linkto | search | tagf
    p: str = ""  # patient_id або "t<tg_id>"
    x: str = ""
    pg: int = 0


class LinkReqCb(CallbackData, prefix="lr"):
    a: str  # list | open | pick | self | guard | reject | done
    r: int = 0
    p: str = ""


class VisitAdmCb(CallbackData, prefix="va"):
    a: str  # day | open | rem | remok | survey | surveyok
    v: str = ""
    d: int = 0  # зсув дня від сьогодні


class CallCb(CallbackData, prefix="cq"):
    a: str  # list | open | take | grab (забрати в колеги) | done | dismiss
    t: int = 0
    p: int = 0
    f: str = "open"


class RepCb(CallbackData, prefix="rp"):
    a: str  # home | doc | vd | ad | reset | comments | general
    v: str = ""
    p: int = 0


class SyncCb(CallbackData, prefix="sy"):
    a: str  # home | check | run | patients


class TrCb(CallbackData, prefix="tr"):
    a: str  # home | links | new | cat | pick | set
    p: int = 30  # період звіту в днях; 0 — увесь час
    c: str = ""  # категорія
    i: int = 0  # traffic_sources.id
    d: int = 0  # support_dialogs.id (ручне уточнення джерела з діалогу)


class SetCb(CallbackData, prefix="st"):
    a: str  # home | flag | flagok | grp | grpoff | launch | testers | tdel | tadd | staff | sm | inv | invr | sig | role | duty | off | offok | txt
    x: str = ""  # flag, flagok — назва; duty, txt — «1» увімкнути, «0» вимкнути
    i: int = 0  # flag, flagok — 1 увімкнути, 2 вимкнути; решта — staff.id


class TxCb(CallbackData, prefix="tx"):
    a: str  # home | grp | key | edit | save | reset | resetok | noop
    g: str = ""
    k: str = ""
