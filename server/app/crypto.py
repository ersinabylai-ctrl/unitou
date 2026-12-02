"""Шифрование исходных текстов Direct при хранении (ТЗ 3.7.4). AES-256-GCM.

Ключ — DIRECT_ENCRYPTION_KEY (base64, 32 байта); если не задан, выводится из SECRET_KEY.
В базе хранится «enc1:<base64(nonce|шифртекст)>». Для аналитики используется
отдельная маскированная копия текста, исходник расшифровывается только для переразметки.
"""

from __future__ import annotations

import base64
import hashlib
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .config import settings

PREFIX = "enc1:"


def _key() -> bytes:
    raw = os.environ.get("DIRECT_ENCRYPTION_KEY", "").strip()
    if raw:
        key = base64.b64decode(raw)
        if len(key) == 32:
            return key
    return hashlib.sha256(("qalapulse-direct:" + settings.secret_key).encode()).digest()


def encrypt(text: str) -> str:
    nonce = os.urandom(12)
    ct = AESGCM(_key()).encrypt(nonce, text.encode("utf-8"), b"direct")
    return PREFIX + base64.b64encode(nonce + ct).decode()


def decrypt(value: str | None) -> str:
    if not value or not value.startswith(PREFIX):
        return value or ""
    blob = base64.b64decode(value[len(PREFIX):])
    return AESGCM(_key()).decrypt(blob[:12], blob[12:], b"direct").decode("utf-8")


def is_encrypted(value: str | None) -> bool:
    return bool(value) and value.startswith(PREFIX)
