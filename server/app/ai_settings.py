"""Ключ Gemini, который администратор вставляет на сайте (без правки .env и перезапуска).

Ключ из переменной окружения GEMINI_API_KEY главнее. Ключ из интерфейса хранится в базе
этого сервера и наружу не отдаётся — только последние 4 символа.
"""

from __future__ import annotations

import logging
from typing import Any

import requests

from . import classifier, db
from .config import settings

KV_KEY = "gemini_api_key"
_source = {"value": "env" if settings.gemini_api_key else "none"}


def load_saved_key() -> None:
    """При старте: если в окружении ключа нет, берём сохранённый на сайте."""
    if settings.gemini_api_key:
        _source["value"] = "env"
        return
    saved = (db.kv_get(KV_KEY, "") or "").strip()
    if saved:
        settings.gemini_api_key = saved
        _source["value"] = "ui"


def status() -> dict[str, Any]:
    keys = settings.gemini_keys
    if settings.gemini_api_key:
        source = _source["value"] if _source["value"] != "none" else "env"
    else:
        source = "file" if keys else "none"
    return {
        "enabled": bool(keys),
        "source": source,
        "keys": len(keys),
        "hint": ", ".join("…" + k[-4:] for k in keys) or None,
        "models": settings.gemini_models if keys else [],
        "key_states": classifier.key_states(),
        "get_key_url": "https://aistudio.google.com/apikey",
    }


class KeyError_(Exception):
    pass


def check_key(key: str, session: Any = None) -> None:
    """Проверка ключа запросом списка моделей — квоту генерации не тратит."""
    http = session or requests
    try:
        r = http.get("https://generativelanguage.googleapis.com/v1beta/models",
                     headers={"x-goog-api-key": key}, params={"pageSize": 1}, timeout=15)
    except Exception as exc:
        logging.getLogger(__name__).warning("Проверка ключа Gemini: %s", exc)
        raise KeyError_("Нет связи с Google. Проверьте интернет на компьютере с сервером и попробуйте ещё раз.") from exc
    if r.status_code in (400, 401, 403):
        raise KeyError_("Google не принял ключ. Скопируйте его заново на aistudio.google.com/apikey.")
    if r.status_code >= 300:
        raise KeyError_(f"Google ответил ошибкой {r.status_code}. Попробуйте позже.")


def check_all(session: Any = None) -> dict[str, Any]:
    """Проверить у Google каждый ключ (список моделей — квоту не тратит)."""
    for i, key in enumerate(settings.gemini_keys):
        try:
            check_key(key, session)
            classifier._key_errors.pop(i, None)
        except KeyError_ as exc:
            if "не принял" in str(exc):
                classifier._key_errors[i] = "invalid"
            else:
                raise
    return status()


def save_key(key: str, session: Any = None) -> dict[str, Any]:
    key = key.strip()
    if len(key) < 20 or any(c.isspace() for c in key):
        raise KeyError_("Это не похоже на ключ Gemini.")
    if _source["value"] == "env" and settings.gemini_api_key:
        raise KeyError_("Ключ уже задан в настройках сервера (GEMINI_API_KEY) — он главнее.")
    check_key(key, session)
    db.kv_set(KV_KEY, key)
    settings.gemini_api_key = key
    _source["value"] = "ui"
    return status()


def remove_key() -> dict[str, Any]:
    if _source["value"] != "ui":
        raise KeyError_("Ключ задан в настройках сервера — уберите его там.")
    db.kv_set(KV_KEY, "")
    settings.gemini_api_key = ""
    _source["value"] = "none"
    return status()
