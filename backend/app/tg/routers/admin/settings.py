"""Адмінка → «⚙️ Налаштування» (лише головні адміністратори): режим запуску, перемикачі, тестувальники, працівники.

Усе, що раніше змінювали тільки в Render (з перезапуском), тепер змінюється тут і діє одразу.
"""
from __future__ import annotations

import time

from aiogram import Bot, F, Router
from aiogram.exceptions import TelegramAPIError
from aiogram.fsm.context import FSMContext
from aiogram.types import BotCommandScopeChat, CallbackQuery, Message
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import Staff, TgUser
from app.services import runtime, threads
from app.services import staff as staff_svc
from app.services.notify import notify_staff
from app.services.staff import active_staff
from app.services.support import esc
from app.tg.callbacks import AdmCb, SetCb, TxCb
from app.tg.profile import STAFF_COMMANDS
from app.tg.routers.admin.common import btn, nav
from app.tg.states import AdminSt
from app.tg.ui import show

router = Router(name="admin_settings")

ON, OFF = "увімк.", "вимк."
# Перемикачі, які потребують підтвердження: що саме зміниться
CONFIRM: dict[tuple[str, bool], str] = {
    ("cliniccards_write_enabled", True): (
        "Коли пацієнт натисне «Підтверджую», бот поставить у ClinicCards статус «Підтверджено». "
        "Якщо коментар візиту порожній, бот впише «Bright Bot»; наявний коментар не змінює."),
    ("patient_send_restricted", False): (
        "Нагадування й анкети отримуватимуть <b>усі</b> пацієнти, які підключили картку в боті, "
        "а не лише тестувальники."),
    ("phone_autoconfirm_single", True): (
        "Якщо за номером знайдено рівно одну картку, бот підключить її одразу, без перевірки адміністратором."),
    ("cabinet_public", True): (
        "Кнопку «Мій кабінет» побачать <b>усі</b>, хто користується ботом, і зможуть увійти. "
        "Доки вимкнено, кабінет бачать лише працівники й тестувальники."),
}


def _deny(staff: Staff) -> bool:
    return not staff.is_head


async def _notify_heads(bot: Bot, session: AsyncSession, actor: Staff, text: str) -> None:
    heads = [s.tg_user_id for s in await active_staff(session) if s.is_head and s.id != actor.id]
    await notify_staff(bot, session, f"settings:{time.time_ns()}", heads, f"⚙️ {esc(actor.signature)}: {text}")


def _flag_line(name: str) -> str:
    return f"{runtime.FLAGS[name]}: <b>{ON if runtime.flag(name) else OFF}</b>"


def _flag_cb(name: str) -> SetCb:
    """Кнопка каже, яке значення поставити, а не «змінити на протилежне»: друге натискання нічого не скасує."""
    return SetCb(a="flag", x=name, i=2 if runtime.flag(name) else 1)


def _switches() -> list[str]:
    names = ["auto_reminders_enabled", "surveys_enabled", "cliniccards_write_enabled", "phone_autoconfirm_single"]
    return names + (["cabinet_public"] if get_settings().cabinet_base else [])


async def render_home(event: CallbackQuery | Message, session: AsyncSession, note: str = "") -> None:
    test_mode = runtime.flag("patient_send_restricted")
    n_staff = len(await active_staff(session))
    mode = (f"🧪 <b>Тестовий режим</b>: нагадування й анкети отримують лише тестувальники ({len(runtime.testers())})"
            if test_mode else "🌍 <b>Відкрито для всіх</b>: нагадування й анкети — усім, хто підключив картку")
    text = ((f"{note}\n\n" if note else "") +
            "⚙️ <b>Налаштування</b>\n\n" + mode + "\n\n" +
            "\n".join(_flag_line(n) for n in _switches()) +
            "\n\n<i>Зміни діють одразу. Інші головні адміністратори отримують сповіщення.</i>")
    rows = [
        [btn(f"🧪 Тестувальники ({len(runtime.testers())})", SetCb(a="testers"))],
        *[[btn(f"{runtime.FLAGS[n]}: {ON if runtime.flag(n) else OFF}", _flag_cb(n))]
          for n in _switches()],
        [btn("🌍 Відкрити бот для всіх" if test_mode else "🧪 Повернути тестовий режим", _flag_cb("patient_send_restricted"))],
        [btn(f"💬 Група з гілками: {'підключено' if threads.group_id() else 'не підключено'}", SetCb(a="grp"))],
        [btn(f"👥 Працівники ({n_staff})", SetCb(a="staff")), btn("📝 Тексти бота", TxCb(a="home"))],
    ]
    await show(event, text, nav(*rows))


@router.callback_query(AdmCb.filter(F.s == "settings"))
@router.callback_query(SetCb.filter(F.a == "home"))
async def home(cb: CallbackQuery, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    if _deny(staff):
        await cb.answer("Доступно головному адміністратору", show_alert=True)
        return
    await cb.answer()
    await state.set_state(None)
    await render_home(cb, session)


# ---------------------------------------------------------------- перемикачі
@router.callback_query(SetCb.filter(F.a.in_({"flag", "flagok"})))
async def toggle(cb: CallbackQuery, callback_data: SetCb, session: AsyncSession, staff: Staff) -> None:
    name = callback_data.x
    if _deny(staff) or name not in runtime.FLAGS:
        await cb.answer()
        return
    target = callback_data.i == 1
    if callback_data.i not in (1, 2) or runtime.flag(name) == target:  # старий екран, друге натискання або колега вже змінив
        await cb.answer(f"Уже {'увімкнено' if target else 'вимкнено'}" if callback_data.i else "Екран оновлено — натисніть ще раз")
        await render_home(cb, session)
        return
    warning = CONFIRM.get((name, target))
    if warning and callback_data.a == "flag":
        await cb.answer()
        title = "Відкрити бот для всіх?" if name == "patient_send_restricted" else f"Увімкнути «{runtime.FLAGS[name]}»?"
        await show(cb, f"⚠️ <b>{esc(title)}</b>\n\n{warning}",
                   nav([btn("✅ Так", SetCb(a="flagok", x=name, i=callback_data.i)), btn("✖️ Скасувати", SetCb(a="home"))], back=None))
        return
    await runtime.set_flag(session, name, target, staff.tg_user_id)
    if name == "patient_send_restricted":
        what = "увімкнено тестовий режим" if target else "бот відкрито для всіх пацієнтів"
    else:
        what = f"{runtime.FLAGS[name]} → {ON if target else OFF}"
    await _notify_heads(cb.bot, session, staff, what)
    await cb.answer("Збережено")
    await render_home(cb, session, note=f"✅ {what[:1].upper() + what[1:]}")


# ---------------------------------------------------------------- група з гілками
@router.callback_query(SetCb.filter(F.a == "grp"))
async def group(cb: CallbackQuery, staff: Staff) -> None:
    await cb.answer()
    if not _deny(staff):
        await render_group(cb)


async def render_group(cb: CallbackQuery) -> None:
    title = "💬 <b>Група з гілками</b>\n\n"
    if threads.group_id():
        await show(cb, title + f"Підключено: <b>{esc(runtime.value(runtime.SUPPORT_GROUP_TITLE, ''))}</b>\n\n"
                               "Кожен пацієнт має свою гілку. Учасники групи бачать усі розмови.\n"
                               "Щоб перейти в іншу групу, надішліть у ній <code>/connect</code>.",
                   nav([btn("🚫 Вимкнути", SetCb(a="grpoff"))], [btn("↩️ До налаштувань", SetCb(a="home"))], back=None))
        return
    await show(cb, title + "Розмови з пацієнтами можна вести в спільній групі: одна гілка — один пацієнт.\n\n"
                           "1. Створіть групу й увімкніть у ній «Теми».\n"
                           "2. Додайте бота адміністратором із правами «Керування темами», «Видалення повідомлень» "
                           "і «Блокування користувачів».\n"
                           "3. Надішліть у групі <code>/connect</code>.\n\n"
                           "Додавайте лише працівників: учасники бачать усі розмови.",
               nav([btn("↩️ До налаштувань", SetCb(a="home"))], back=None))


@router.callback_query(SetCb.filter(F.a == "grpoff"))
async def group_off(cb: CallbackQuery, session: AsyncSession, staff: Staff) -> None:
    if _deny(staff):
        await cb.answer()
        return
    if threads.group_id():
        await threads.disconnect(session, staff.tg_user_id)
        await _notify_heads(cb.bot, session, staff, "вимкнено групу з гілками. Розмови — в адмінці, «💬 Повідомлення»")
    await cb.answer("Вимкнено")
    await render_group(cb)


# ---------------------------------------------------------------- тестувальники
async def render_testers(event: CallbackQuery | Message, session: AsyncSession, note: str = "") -> None:
    env_ids, bot_ids = runtime.env_testers(), runtime.bot_testers()
    users = {u.tg_user_id: u for u in await session.scalars(select(TgUser).where(TgUser.tg_user_id.in_(env_ids | bot_ids)))}

    def name(tg_id: int) -> str:
        u = users.get(tg_id)
        return f"{u.display_name} · {tg_id}" if u else f"ID {tg_id} (ще не запускав бота)"

    lines = [f"• {esc(name(i))}" for i in sorted(bot_ids)] + [f"• {esc(name(i))} — <i>задано в Render</i>" for i in sorted(env_ids)]
    text = ((f"{note}\n\n" if note else "") +
            "🧪 <b>Тестувальники</b>\nУ тестовому режимі нагадування й анкети отримують лише вони.\n\n" +
            ("\n".join(lines) if lines else "Поки нікого.") +
            "\n\nДодати: кнопкою нижче за Telegram ID (людина дізнається його командою /myid) "
            "або в картці пацієнта — «🧪 Додати в тест».")
    rows = [[btn(f"✖️ {name(i)[:40]}", SetCb(a="tdel", i=i))] for i in sorted(bot_ids)]
    rows.append([btn("➕ Додати за Telegram ID", SetCb(a="tadd"))])
    rows.append([btn("↩️ До налаштувань", SetCb(a="home"))])
    await show(event, text, nav(*rows, back=None))


@router.callback_query(SetCb.filter(F.a == "testers"))
async def testers(cb: CallbackQuery, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    if _deny(staff):
        await cb.answer()
        return
    await cb.answer()
    await state.set_state(None)
    await render_testers(cb, session)


@router.callback_query(SetCb.filter(F.a == "tdel"))
async def tester_delete(cb: CallbackQuery, callback_data: SetCb, session: AsyncSession, staff: Staff) -> None:
    if _deny(staff):
        await cb.answer()
        return
    removed = await runtime.remove_tester(session, callback_data.i, staff.tg_user_id)
    await cb.answer("Прибрано з тесту" if removed else "Уже прибрано")
    await render_testers(cb, session)


@router.callback_query(SetCb.filter(F.a == "tadd"))
async def tester_add_ask(cb: CallbackQuery, staff: Staff, state: FSMContext) -> None:
    if _deny(staff):
        await cb.answer()
        return
    await cb.answer()
    await state.set_state(AdminSt.tester_id)
    await show(cb, "Надішліть Telegram ID тестувальника (лише цифри).\nЛюдина може дізнатися свій ID, надіславши боту /myid.",
               nav([btn("✖️ Скасувати", SetCb(a="testers"))], back=None))


@router.message(AdminSt.tester_id, F.text)
async def tester_add(message: Message, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    raw = message.text.strip().replace(" ", "")
    if _deny(staff):
        await state.set_state(None)
        return
    if not raw.isdigit() or not 1 <= len(raw) <= 15 or int(raw) == 0:
        await message.answer("Це не схоже на Telegram ID. Надішліть лише цифри, напр. 386536228.",
                             reply_markup=nav([btn("✖️ Скасувати", SetCb(a="testers"))], back=None))
        return
    await state.set_state(None)
    added = await runtime.add_tester(session, int(raw), staff.tg_user_id)
    await render_testers(message, session, note="✅ Додано" if added else "Цей ID уже в списку")


# ---------------------------------------------------------------- працівники
def _role(s: Staff) -> str:
    return "головний адміністратор" if s.is_head else "адміністратор"


async def render_staff(event: CallbackQuery | Message, session: AsyncSession, note: str = "") -> None:
    rows_db = await active_staff(session)
    lines = []
    for s in rows_db:
        marks = [_role(s)] + (["черговий"] if s.is_duty else []) + (["редагує тексти"] if s.can_edit_texts and not s.is_head else [])
        lines.append(f"• <b>{esc(s.signature)}</b> — {', '.join(marks)}")
    text = ((f"{note}\n\n" if note else "") + "👥 <b>Працівники</b>\n\n" + "\n".join(lines) +
            "\n\nНовий працівник отримує доступ за одноразовим посиланням: створіть його й надішліть людині. "
            "Черговий отримує сповіщення про нові звернення без відповідального.")
    rows = [[btn(f"{'🟢 ' if s.is_duty else ''}{s.signature}"[:48], SetCb(a="sm", i=s.id))] for s in rows_db]
    rows.append([btn("➕ Запросити адміністратора", SetCb(a="inv", x="admin"))])
    rows.append([btn("➕ Запросити головного адміністратора", SetCb(a="inv", x="head"))])
    rows.append([btn("↩️ До налаштувань", SetCb(a="home"))])
    await show(event, text, nav(*rows, back=None))


@router.callback_query(SetCb.filter(F.a == "staff"))
async def staff_list(cb: CallbackQuery, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    if _deny(staff):
        await cb.answer()
        return
    await cb.answer()
    await state.set_state(None)
    await render_staff(cb, session)


@router.callback_query(SetCb.filter(F.a == "inv"))
async def staff_invite(cb: CallbackQuery, callback_data: SetCb, session: AsyncSession, staff: Staff) -> None:
    if _deny(staff) or callback_data.x not in ("admin", "head"):
        await cb.answer()
        return
    await cb.answer()
    raw = await staff_svc.create_staff_invite(session, callback_data.x, staff.tg_user_id)
    me = await cb.bot.me()
    role = "головного адміністратора" if callback_data.x == "head" else "адміністратора"
    await show(cb, f"🔗 <b>Запрошення для {role}</b>\n\n<code>https://t.me/{me.username}?start={raw}</code>\n\n"
                   f"Надішліть посилання працівнику. Воно одноразове й діє {staff_svc.STAFF_INVITE_TTL_HOURS} год. "
                   "Після відкриття людина з'явиться в списку, а ви отримаєте сповіщення.",
               nav([btn("↩️ До працівників", SetCb(a="staff"))], back=None))


async def render_member(event: CallbackQuery | Message, session: AsyncSession, member: Staff, note: str = "") -> None:
    user = await session.get(TgUser, member.tg_user_id)
    who = f"{user.display_name}{' (@' + user.username + ')' if user and user.username else ''}" if user else f"ID {member.tg_user_id}"
    env = staff_svc.env_head(member.tg_user_id)
    text = ((f"{note}\n\n" if note else "") +
            f"👤 <b>{esc(member.signature)}</b>\nTelegram: {esc(who)}\nРоль: {_role(member)}"
            f"{' (задано в Render)' if env else ''}\nЧерговий: {'так' if member.is_duty else 'ні'}\n"
            f"Редагує тексти бота: {'так' if member.can_edit_texts or member.is_head else 'ні'}"
            f"{' (головні — завжди)' if member.is_head else ''}\n\n"
            "<i>ПІБ бачать колеги в адмінці; пацієнт бачить підпис «Відділ турботи Bright».</i>")
    rows = [
        [btn("✏️ Змінити ПІБ", SetCb(a="sig", i=member.id))],
        [btn("🟢 Зняти чергування" if member.is_duty else "🟢 Призначити черговим", SetCb(a="duty", i=member.id, x="0" if member.is_duty else "1"))],
    ]
    if not member.is_head:
        rows.append([btn(f"📝 Редагує тексти: {'так' if member.can_edit_texts else 'ні'}", SetCb(a="txt", i=member.id, x="0" if member.can_edit_texts else "1"))])
    if not env:
        rows.append([btn("👤 Зробити адміністратором" if member.is_head else "👑 Зробити головним",
                         SetCb(a="role", i=member.id, x="admin" if member.is_head else "head"))])
        rows.append([btn("🚫 Вимкнути доступ", SetCb(a="off", i=member.id))])
    rows.append([btn("↩️ До працівників", SetCb(a="staff"))])
    await show(event, text, nav(*rows, back=None))


async def _member(session: AsyncSession, cb: CallbackQuery, staff: Staff, staff_id: int) -> Staff | None:
    if _deny(staff):
        await cb.answer()
        return None
    member = await session.get(Staff, staff_id)
    if member is None or not member.active:
        await cb.answer("Працівника не знайдено", show_alert=True)
        return None
    return member


@router.callback_query(SetCb.filter(F.a == "sm"))
async def member(cb: CallbackQuery, callback_data: SetCb, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    m = await _member(session, cb, staff, callback_data.i)
    if m:
        await cb.answer()
        await state.set_state(None)
        await render_member(cb, session, m)


@router.callback_query(SetCb.filter(F.a == "duty"))
async def member_duty(cb: CallbackQuery, callback_data: SetCb, session: AsyncSession, staff: Staff) -> None:
    m = await _member(session, cb, staff, callback_data.i)
    if m is None:
        return
    if callback_data.x not in ("0", "1") or m.is_duty == (callback_data.x == "1"):
        await cb.answer("Екран оновлено")
        await render_member(cb, session, m)
        return
    await staff_svc.set_duty(session, m.id if callback_data.x == "1" else None, staff.tg_user_id)
    await cb.answer("Збережено")
    await _notify_heads(cb.bot, session, staff, f"черговий — {esc(m.signature) if m.is_duty else 'не призначено'}")
    await render_member(cb, session, m)


@router.callback_query(SetCb.filter(F.a == "txt"))
async def member_texts(cb: CallbackQuery, callback_data: SetCb, session: AsyncSession, staff: Staff) -> None:
    m = await _member(session, cb, staff, callback_data.i)
    if m is None:
        return
    if callback_data.x in ("0", "1"):
        m.can_edit_texts = callback_data.x == "1"
    await cb.answer("Збережено")
    await render_member(cb, session, m)


@router.callback_query(SetCb.filter(F.a == "role"))
async def member_role(cb: CallbackQuery, callback_data: SetCb, session: AsyncSession, staff: Staff) -> None:
    m = await _member(session, cb, staff, callback_data.i)
    if m is None:
        return
    error = await staff_svc.set_role(session, m, callback_data.x, staff)
    if error:
        await cb.answer(error, show_alert=True)
        return
    await cb.answer("Збережено")
    await _notify_heads(cb.bot, session, staff, f"{esc(m.signature)} — тепер {_role(m)}")
    await render_member(cb, session, m)


@router.callback_query(SetCb.filter(F.a.in_({"off", "offok"})))
async def member_off(cb: CallbackQuery, callback_data: SetCb, session: AsyncSession, staff: Staff) -> None:
    m = await _member(session, cb, staff, callback_data.i)
    if m is None:
        return
    if callback_data.a == "off":
        await cb.answer()
        await show(cb, f"🚫 Вимкнути доступ до адмінки для <b>{esc(m.signature)}</b>?\n\n"
                       "Людина перестане отримувати сповіщення й бачити адмінку. Повернути можна новим запрошенням.",
                   nav([btn("✅ Так, вимкнути", SetCb(a="offok", i=m.id)), btn("✖️ Скасувати", SetCb(a="sm", i=m.id))], back=None))
        return
    error = await staff_svc.deactivate(session, m, staff)
    if error:
        await cb.answer(error, show_alert=True)
        return
    await cb.answer("Доступ вимкнено")
    removed = await threads.remove_member(cb.bot, m.tg_user_id)
    try:
        await cb.bot.delete_my_commands(scope=BotCommandScopeChat(chat_id=m.tg_user_id))
    except TelegramAPIError:
        pass
    await _notify_heads(cb.bot, session, staff, f"вимкнено доступ: {esc(m.signature)}")
    await render_staff(cb, session, note=f"🚫 Доступ для {esc(m.signature)} вимкнено" + (
        "" if removed else "\n⚠️ Видаліть цю людину з групи з гілками вручну: у бота не вийшло"))


@router.callback_query(SetCb.filter(F.a == "sig"))
async def member_signature_ask(cb: CallbackQuery, callback_data: SetCb, session: AsyncSession, staff: Staff,
                               state: FSMContext) -> None:
    m = await _member(session, cb, staff, callback_data.i)
    if m is None:
        return
    await cb.answer()
    await state.set_state(AdminSt.staff_signature)
    await state.update_data(staff_id=m.id)
    await show(cb, f"Надішліть ПІБ для <b>{esc(m.signature)}</b> (до 60 символів), напр. «Коваленко Олена».",
               nav([btn("✖️ Скасувати", SetCb(a="sm", i=m.id))], back=None))


@router.message(AdminSt.staff_signature, F.text)
async def member_signature_save(message: Message, session: AsyncSession, staff: Staff, state: FSMContext) -> None:
    staff_id = (await state.get_data()).get("staff_id", 0)
    m = await session.get(Staff, staff_id)
    sig = message.text.strip()
    if _deny(staff) or m is None:
        await state.set_state(None)
        return
    if not sig or len(sig) > 60:
        await message.answer("ПІБ має бути від 1 до 60 символів. Спробуйте ще раз.")
        return
    m.signature = sig
    await state.set_state(None)
    await render_member(message, session, m, note="✅ ПІБ збережено")


async def welcome_new_staff(bot: Bot, session: AsyncSession, member: Staff, created_by: int | None) -> None:
    """Після відкриття запрошення: команди адмінки й сповіщення головним."""
    try:
        await bot.set_my_commands(STAFF_COMMANDS, scope=BotCommandScopeChat(chat_id=member.tg_user_id))
    except TelegramAPIError:
        pass
    heads = [s.tg_user_id for s in await active_staff(session) if s.is_head and s.id != member.id]
    if created_by and created_by not in heads:
        heads.append(created_by)
    await notify_staff(bot, session, f"staff_joined:{member.id}:{time.time_ns()}", heads,
                       f"👥 До команди приєднався працівник: <b>{esc(member.signature)}</b> ({_role(member)}). "
                       "ПІБ можна змінити в «⚙️ Налаштування → Працівники».")
