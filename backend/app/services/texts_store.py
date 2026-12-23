"""Редактор текстів бота: зміни зберігаються в text_overrides і підміняють значення в app.tg.texts.

Код звертається до текстів як `texts.X` у момент надсилання, тож зміна діє одразу, без перезапуску.
Стандартні значення лишаються в tg/texts.py — «Повернути стандартний» відновлює їх.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from html.parser import HTMLParser
from string import Formatter

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.clock import now_utc
from app.db.models import TextOverride
from app.tg import texts

log = logging.getLogger("texts")

# Стандартні значення — знімок модуля texts до будь-яких змін
DEFAULTS: dict[str, str] = {k: v for k, v in vars(texts).items() if k.isupper() and isinstance(v, str)}

# Кнопка «🏠 Головне меню» розпізнається за текстом (фільтри обробників) — її не редагуємо.
# Кнопки старих нагадувань (до зміни ТЗ) теж не показуємо: нові нагадування їх не мають.
NOT_EDITABLE = {"MENU_BUTTON", "RM_CANCEL", "RM_CALL", "RM_CANCEL_ASK", "RM_CANCEL_YES", "RM_CANCEL_DONE"}

GROUPS: dict[str, str] = {
    "start": "👋 Привітання й опис бота",
    "menu": "🏠 Головне меню й кнопки",
    "book": "🗓 Запис на прийом",
    "care": "🩷 Відділ турботи й відгуки",
    "profile": "👤 Картка й візити",
    "reminder": "🔔 Нагадування",
    "survey": "⭐ Анкета після прийому",
    "other": "📄 Інше",
}

LABELS: dict[str, str] = {
    "GREETING": "Привітання після Start",
    "BOT_DESCRIPTION": "Опис бота до натискання Start",
    "BOT_SHORT_DESCRIPTION": "Короткий опис (профіль бота)",
    "MENU_TITLE": "Заголовок головного меню",
    "BTN_BOOK": "Кнопка «Записатися на прийом»",
    "BTN_VISITS": "Кнопка «Мої візити»",
    "BTN_CARE": "Кнопка «Відділ турботи»",
    "BTN_SUPPORT": "Кнопка «Поставити запитання»",
    "BTN_FEEDBACK": "Кнопка «Залишити відгук»",
    "BTN_PRICES": "Кнопка «Ціни на послуги»",
    "BTN_DOCTORS": "Кнопка «Наші лікарі»",
    "BTN_ABOUT": "Кнопка «Про клініку»",
    "BTN_SHOP": "Кнопка «Bright Shop»",
    "BTN_PROFILE": "Кнопка «Мій профіль»",
    "BTN_CABINET": "Кнопка «Мій кабінет»",
    "CABINET_LOGIN": "Посилання для входу в кабінет",
    "CABINET_FILE": "Підпис до файлу, надісланого з кабінету",
    "CABINET_CLOSED": "Кабінет ще не відкрито",
    "BTN_CONNECT": "Кнопка «Підключити профіль»",
    "BTN_VIDEOS": "Кнопка «Корисні відео»",
    "BTN_ADMIN": "Кнопка «Адмінка» (для працівників)",
    "BTN_BACK_MENU": "Кнопка повернення в головне меню",
    "BTN_BACK": "Кнопка «Назад»",
    "BTN_SKIP": "Кнопка «Пропустити» (анкета)",
    "BTN_SHARE_PHONE": "Кнопка «Поділитися номером»",
    "BTN_NOT_ME": "Кнопка «Це не я»",
    "BTN_SURVEY": "Кнопка «Оцінити прийом»",
    "BOOK_INTRO": "Перший екран запису",
    "BTN_BOOK_DOCTOR": "Кнопка «Обрати лікаря»",
    "BTN_BOOK_CONSULT": "Кнопка «Записатися на консультацію»",
    "BOOK_DOCTORS_TITLE": "Заголовок списку лікарів",
    "BTN_BOOK_TO_DOCTOR": "Картка лікаря: «Записатися до лікаря»",
    "BTN_BOOK_DOCTOR_CONSULT": "Картка лікаря: «Консультація»",
    "BOOK_CONTACT_ASK": "Питання «Як зручніше продовжити?»",
    "BTN_CONTACT_CALL": "Кнопка «Зателефонуйте мені»",
    "BTN_CONTACT_CHAT": "Кнопка «Напишіть мені тут»",
    "BOOK_PHONE_ASK": "Прохання залишити номер",
    "BOOK_PHONE_BAD": "Номер не розпізнано",
    "BOOK_CONSULT_SENT": "Подяка: запит на консультацію",
    "BOOK_DOCTOR_SENT": "Подяка: запис до лікаря",
    "CARE_INTRO": "Екран «Відділ турботи»",
    "SUPPORT_INTRO": "Екран «Поставити запитання»",
    "SUPPORT_RECEIVED": "Підтвердження: повідомлення отримано",
    "SUPPORT_OFFHOURS": "Неробочий час",
    "SUPPORT_SIGNATURE": "Підпис під відповідями адміністратора",
    "FEEDBACK_PROMPT": "Прохання написати відгук",
    "FEEDBACK_THANKS": "Подяка за відгук",
    "REQUEST_ACCEPTED": "Запит прийнято",
    "CONNECT_INTRO": "Підключення профілю (зі згодою)",
    "CONTACT_NOT_OWN": "Поділились чужим номером",
    "CONNECT_REQUEST_SENT": "Запит на підключення надіслано",
    "CONNECT_PENDING": "Запит на підключення вже на перевірці",
    "LINK_CONFIRMED": "Профіль підключено",
    "LINK_REJECTED": "Картку не знайдено",
    "INVITE_INVALID": "Посилання-запрошення недійсне",
    "NOT_ME_DONE": "Після «Це не я»",
    "MARKETING_ON": "Новини та акції: увімкнено",
    "MARKETING_OFF": "Новини та акції: вимкнено",
    "VISITS_NOT_LINKED": "«Мої візити» без підключеної картки",
    "VISITS_EMPTY": "«Мої візити»: візитів немає",
    "REMINDER": "Текст нагадування",
    "RM_CONFIRM": "Кнопка «Підтверджую»",
    "RM_RESCHEDULE": "Кнопка «Потрібно перенести»",
    "RM_THANKS_CONFIRM": "Подяка за підтвердження",
    "RM_RESCHEDULE_DONE": "Після «Потрібно перенести»",
    "RM_CALL_DONE": "Запит на дзвінок прийнято",
    "RM_ALREADY": "Відповідь уже отримано",
    "RM_STALE": "Запис змінився, кнопки неактивні",
    "SURVEY_INVITE": "Запрошення пройти анкету",
    "SURVEY_Q1": "Питання 1 (оцінка 1–5)",
    "SURVEY_Q1_COMMENT": "Коментар до оцінки 1–5",
    "SURVEY_Q2": "Питання 2 (рекомендація 0–10)",
    "SURVEY_Q2_COMMENT": "Коментар до оцінки 0–10",
    "SURVEY_THANKS": "Подяка після анкети",
    "SURVEY_ALREADY": "Анкету вже заповнено",
    "DOCTORS_TITLE": "Заголовок «Наші лікарі»",
    "DOCTOR_BOOK": "Кнопка запису в картці лікаря",
    "STAFF_FREE_TEXT_HINT": "Підказка працівнику (вільний текст)",
    "VIDEOS_SOON": "«Корисні відео» (поки вимкнено)",
}

# Підстановки: {назва} у тексті замінюється на значення. Інших дужок у цих текстах бути не може.
PLACEHOLDERS: dict[str, dict[str, str]] = {
    "REMINDER": {"date": "дата", "time": "час", "doctor": "лікар"},
    "RM_THANKS_CONFIRM": {"date": "дата", "time": "час"},
    "SUPPORT_OFFHOURS": {"when": "коли відповімо"},
    "SURVEY_INVITE": {"date": "дата візиту"},
    "LINK_CONFIRMED": {"name": "ім'я з картки"},
}
SAMPLE = {"date": "15 грудня, понеділок", "time": "10:00", "doctor": "Окружко Анна Сергіївна",
          "when": "завтра о 09:00", "name": "Іваненко Марія"}

LIMITS = {"BOT_DESCRIPTION": 512, "BOT_SHORT_DESCRIPTION": 120}
BUTTON_LIMIT = 40
TEXT_LIMIT = 3500


def is_plain(key: str) -> bool:
    """Кнопки й опис бота — звичайний текст без форматування."""
    return key.startswith(("BTN_", "BOT_")) or key in {"RM_CONFIRM", "RM_RESCHEDULE", "DOCTOR_BOOK", "MARKETING_ON", "MARKETING_OFF"}


def is_button(key: str) -> bool:
    return key.startswith("BTN_") or key in {"RM_CONFIRM", "RM_RESCHEDULE", "DOCTOR_BOOK", "MARKETING_ON", "MARKETING_OFF"}


def group_of(key: str) -> str:
    if key in {"GREETING", "BOT_DESCRIPTION", "BOT_SHORT_DESCRIPTION"}:
        return "start"
    if key.startswith(("BOOK_", "BTN_BOOK", "BTN_CONTACT")):
        return "book"
    if key in {"BTN_SURVEY", "BTN_SKIP"} or key.startswith("SURVEY_"):
        return "survey"
    if key.startswith(("RM_", "REMINDER")):
        return "reminder"
    if key.startswith(("CARE_", "SUPPORT_", "FEEDBACK_", "REQUEST_")) or key in {"BTN_SUPPORT", "BTN_FEEDBACK"}:
        return "care"
    if key.startswith(("CONNECT_", "CONTACT_", "LINK_", "INVITE_", "NOT_ME", "MARKETING_", "VISITS_", "CABINET_")) or key in {
            "BTN_SHARE_PHONE", "BTN_NOT_ME", "BTN_CONNECT", "BTN_PROFILE"}:
        return "profile"
    if key.startswith("BTN_") or key == "MENU_TITLE":
        return "menu"
    return "other"


def editable() -> list[str]:
    return [k for k in DEFAULTS if k not in NOT_EDITABLE]


def keys_in(group: str) -> list[str]:
    return [k for k in editable() if group_of(k) == group]


def current(key: str) -> str:
    return getattr(texts, key)


def is_changed(key: str) -> bool:
    return current(key) != DEFAULTS[key]


def label(key: str) -> str:
    return LABELS.get(key, key)


def render_sample(key: str, value: str) -> str:
    return value.format(**SAMPLE) if key in PLACEHOLDERS else value


@dataclass
class Check:
    error: str | None = None
    warning: str | None = None


def kind(key: str) -> str:
    return "button" if is_button(key) else "plain" if is_plain(key) else "html"


def limit_of(key: str) -> int:
    return LIMITS.get(key) or (BUTTON_LIMIT if is_button(key) else TEXT_LIMIT)


# Розмітка, яку приймає Telegram (parse_mode=HTML). Бот бере її з самого Telegram (message.html_text),
# а вебпанель надсилає власну — тож перевіряємо тут, щоб зламаний текст не дійшов до пацієнтів.
_TAGS: dict[str, set[str]] = {
    "b": set(), "strong": set(), "i": set(), "em": set(), "u": set(), "ins": set(), "s": set(), "strike": set(),
    "del": set(), "a": {"href"}, "code": {"class"}, "pre": set(), "tg-spoiler": set(), "span": {"class"},
    "blockquote": {"expandable"}, "tg-emoji": {"emoji-id"},
}
_ENTITY = re.compile(r"&(?!(?:lt|gt|amp|quot|#\d+|#x[0-9a-fA-F]+);)")
_BARE_LT = re.compile(r"<(?![a-zA-Z/])")


class _Html(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.stack: list[str] = []
        self.error: str | None = None

    def fail(self, why: str) -> None:
        self.error = self.error or why

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag not in _TAGS:
            return self.fail(f"Telegram не знає розмітки <{tag}>")
        extra = {name for name, _ in attrs} - _TAGS[tag]
        if extra or (tag == "a" and not dict(attrs).get("href")):
            return self.fail(f"Зайві або порожні параметри в <{tag}>")
        if tag == "a" and not (dict(attrs)["href"] or "").startswith(("https://", "http://", "tg://")):
            return self.fail("Посилання має починатися з https://")
        if tag == "span" and dict(attrs).get("class") != "tg-spoiler":
            return self.fail("Telegram приймає <span> лише як прихований текст")
        self.stack.append(tag)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.fail(f"Telegram не приймає <{tag}/>")

    def handle_endtag(self, tag: str) -> None:
        if not self.stack or self.stack[-1] != tag:
            return self.fail(f"Розмітку </{tag}> закрито не в тому місці")
        self.stack.pop()

    def handle_entityref(self, name: str) -> None:
        if name not in {"lt", "gt", "amp", "quot"}:
            self.fail(f"Telegram не знає символу &{name};")


def html_error(value: str) -> str | None:
    """Чому Telegram не прийме цей текст як HTML; None — прийме."""
    if _ENTITY.search(value):
        return "Символ & треба записати як &amp;"
    if _BARE_LT.search(value):
        return "Символ < треба записати як &lt;"
    parser = _Html()
    parser.feed(value)
    parser.close()
    if parser.error:
        return parser.error
    if parser.stack:
        return f"Розмітку <{parser.stack[-1]}> не закрито"
    return None


def validate(key: str, value: str) -> Check:
    value = value.strip()
    if not value:
        return Check("Текст порожній")
    limit = limit_of(key)
    if len(value) > limit:
        return Check(f"Задовгий текст: {len(value)} символів, можна до {limit}")
    if is_button(key) and "\n" in value:
        return Check("Назва кнопки має бути в один рядок")
    if not is_plain(key) and (bad := html_error(value)):
        return Check(bad)
    allowed = PLACEHOLDERS.get(key)
    if allowed is None:
        return Check()
    try:
        fields = {f for _, f, _, _ in Formatter().parse(value) if f is not None}
    except ValueError:
        return Check("Фігурні дужки { } тут лише для підстановок, напр. {date}. Перевірте, що кожна дужка закрита")
    unknown = fields - set(allowed)
    if unknown:
        names = ", ".join("{" + k + "} — " + v for k, v in allowed.items())
        return Check(f"Невідома підстановка: {', '.join('{' + u + '}' for u in sorted(unknown))}. Можна: {names}")
    missing = set(allowed) - fields
    if missing:
        return Check(warning="У тексті немає: " + ", ".join("{" + m + "} (" + allowed[m] + ")" for m in sorted(missing)))
    return Check()


def apply(key: str, value: str | None) -> None:
    setattr(texts, key, DEFAULTS[key] if value is None else value)


def reset_all() -> None:
    """Для тестів і перед повторним завантаженням."""
    for k, v in DEFAULTS.items():
        setattr(texts, k, v)


async def load(session: AsyncSession) -> int:
    rows = (await session.scalars(select(TextOverride))).all()
    reset_all()  # після await: скидання й застосування йдуть без перемикання задач, проміжних текстів ніхто не побачить
    applied = 0
    for row in rows:
        if row.key in DEFAULTS and row.key not in NOT_EDITABLE:
            apply(row.key, row.value)
            applied += 1
    return applied


async def save(session: AsyncSession, key: str, value: str, actor_tg_id: int) -> None:
    if key not in DEFAULTS or key in NOT_EDITABLE:
        raise KeyError(key)
    row = await session.get(TextOverride, key)
    if row is None:
        session.add(TextOverride(key=key, value=value, updated_by=actor_tg_id, updated_at=now_utc()))
    else:
        row.value, row.updated_by, row.updated_at = value, actor_tg_id, now_utc()
    await session.flush()
    apply(key, value)
    log.info("Text %s changed by %s", key, actor_tg_id)


async def restore(session: AsyncSession, key: str, actor_tg_id: int) -> None:
    row = await session.get(TextOverride, key)
    if row is not None:
        await session.delete(row)
        await session.flush()
    apply(key, None)
    log.info("Text %s restored to default by %s", key, actor_tg_id)


async def info(session: AsyncSession, key: str) -> TextOverride | None:
    return await session.get(TextOverride, key)
