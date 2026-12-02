"""Маскирование персональных данных (ТЗ 3.7.4, 5.3).

Маскируем до отправки текста в LLM и до показа в аналитике.
"""

from __future__ import annotations

import hashlib
import re

from .config import settings

_IIN = re.compile(r"(?<!\d)\d{12}(?!\d)")
_CARD = re.compile(r"(?<!\d)(?:\d[ -]?){15,18}\d(?!\d)")
_PHONE = re.compile(
    r"(?<![\w+])(?:\+7|8)[\s\-()]*\d{3}[\s\-()]*\d{3}[\s\-]*\d{2}[\s\-]*\d{2}(?!\d)"
)
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
_FIO = re.compile(
    r"\b[А-ЯЁӘҒҚҢӨҰҮҺІ][а-яёәғқңөұүһі]+\s+[А-ЯЁӘҒҚҢӨҰҮҺІ][а-яёәғқңөұүһі]+\s+"
    r"[А-ЯЁӘҒҚҢӨҰҮҺІ][а-яёәғқңөұүһі]*(?:вич|вна|чна|ична|улы|ұлы|қызы|кызы)\b"
)
_FIO_INITIALS = re.compile(
    r"\b[А-ЯЁӘҒҚҢӨҰҮҺІ][а-яёәғқңөұүһі]{2,}\s+[А-ЯЁӘҒҚҢӨҰҮҺІ]\.\s?[А-ЯЁӘҒҚҢӨҰҮҺІ]\.?"
)
# Для Direct: «Имя Фамилия» без отчества (два слова с заглавной не в начале предложения
# и не после обозначения улицы).
_NAME_PAIR = re.compile(
    r"(?<![.!?:]\s)(?<!^)(?<!ул\.\s)(?<!улица\s)(?<!улице\s)(?<!проспект\s)(?<!мкр\.\s)"
    r"\b[А-ЯЁӘҒҚҢӨҰҮҺІ][а-яёәғқңөұүһі]{2,}\s+[А-ЯЁӘҒҚҢӨҰҮҺІ][а-яёәғқңөұүһі]{2,}\b"
)
_NAME_BEFORE_CONTACT = re.compile(
    r"\b[А-ЯЁӘҒҚҢӨҰҮҺІ][а-яёәғқңөұүһі]{2,}\s+[А-ЯЁӘҒҚҢӨҰҮҺІ][а-яёәғқңөұүһі]{2,}(?=,?\s*(?:\[телефон\]|тел|\[ИИН\]|ИИН))"
)
_APARTMENT = re.compile(r"\b(кв\.?|квартира|пәтер)\s*№?\s*\d+[а-я]?", re.IGNORECASE)
_HOUSE = re.compile(r"\b(д\.|дом|үй)\s*№?\s*\d+[а-я/\d]*", re.IGNORECASE)


def mask_pii(text: str, *, strict: bool = False) -> str:
    """Заменяет ИИН, карты, телефоны, e-mail, ФИО. strict=True также скрывает дом и квартиру."""
    if not text:
        return text
    out = _EMAIL.sub("[email]", text)
    out = _IIN.sub("[ИИН]", out)
    out = _CARD.sub("[номер]", out)
    out = _PHONE.sub("[телефон]", out)
    out = _FIO.sub("[ФИО]", out)
    out = _FIO_INITIALS.sub("[ФИО]", out)
    if strict:
        out = _NAME_BEFORE_CONTACT.sub("[ФИО]", out)
        out = _NAME_PAIR.sub("[ФИО]", out)
        out = _APARTMENT.sub(r"\1 [скрыто]", out)
        out = _HOUSE.sub(r"\1 [скрыто]", out)
    return out


def contains_pii(text: str) -> bool:
    return mask_pii(text, strict=True) != text


def pseudonymize(author: str | None) -> str | None:
    """Псевдонимизированный идентификатор автора: необратимый хэш с секретом."""
    if not author:
        return None
    digest = hashlib.sha256(f"{settings.secret_key}:{author}".encode("utf-8"))
    return "a_" + digest.hexdigest()[:16]
