"""Ключи Gemini, которые администратор вставляет на сайте (без правки .env и перезапуска).

Ключей может быть несколько: когда у одного кончается бесплатная квота, запрос уходит следующему.
Ключи из настроек сервера (GEMINI_API_KEY, GEMINI_API_KEY_2…, файл gemini_keys.txt) идут первыми,
ключи с сайта — после них. Ключи с сайта хранятся в базе этого сервера и наружу не отдаются —
только последние 4 символа.
"""

from __future__ import annotations

import json
import logging
import threading
from typing import Any

import requests

from . import classifier, db
from .config import settings

log = logging.getLogger(__name__)

KV_KEYS = "gemini_ui_keys"      # список ключей, вставленных на сайте (JSON)
KV_LEGACY = "gemini_api_key"    # старый формат: один ключ
SAMPLE_TEXT = "В общежитии № 3 вторую неделю нет горячей воды на 4 этаже, просим срочно починить."

_ui_keys: list[str] = []
_relabel = {"running": False, "done": 0, "total": 0}
_lock = threading.Lock()


class KeyError_(Exception):
    pass


def _hint(key: str) -> str:
    return "…" + key[-4:]


def _stored() -> list[str]:
    raw = db.kv_get(KV_KEYS, "") or ""
    try:
        keys = [str(k).strip() for k in json.loads(raw)] if raw else []
    except ValueError:
        keys = []
    legacy = (db.kv_get(KV_LEGACY, "") or "").strip()
    if legacy and legacy not in keys:
        keys.insert(0, legacy)
    return [k for k in keys if k]


def _apply(keys: list[str]) -> None:
    """Подставить ключи с сайта в настройки: в конец цепочки, после ключей сервера."""
    global _ui_keys
    base = [k for k in settings.gemini_extra_keys if k not in _ui_keys]
    _ui_keys = list(keys)
    settings.gemini_extra_keys = base + [k for k in keys if k not in base]
    # Номера ключей сдвинулись — сбрасываем отметки «не принят» и паузы по квоте.
    classifier._key_errors.clear()
    classifier._key_last_ok.clear()
    classifier._blocked_until.clear()


def _save(keys: list[str]) -> None:
    db.kv_set(KV_KEYS, json.dumps(keys))
    db.kv_set(KV_LEGACY, "")
    _apply(keys)


def load_saved_key() -> None:
    """При старте сервера: подключить ключи, сохранённые на сайте."""
    _apply(_stored())


def _origin(key: str) -> str:
    if key in _ui_keys:
        return "ui"
    if key == settings.gemini_api_key:
        return "env"
    return "file"


def pending_count() -> int:
    row = db.query_one("SELECT count(*) AS n FROM items WHERE classified_by = 'rules'")
    return int(row["n"]) if row else 0


def status() -> dict[str, Any]:
    keys = settings.gemini_keys
    states = classifier.key_states()
    origins = [_origin(k) for k in keys]
    for st, origin in zip(states, origins):
        st["origin"] = origin
        st["removable"] = origin == "ui"
    if not keys:
        source = "none"
    elif "env" in origins:
        source = "env"
    elif "file" in origins:
        source = "file"
    else:
        source = "ui"
    return {
        "enabled": bool(keys),
        "source": source,
        "keys": len(keys),
        "hint": ", ".join(_hint(k) for k in keys) or None,
        "models": settings.gemini_models if keys else [],
        "key_states": states,
        "get_key_url": "https://aistudio.google.com/apikey",
        "pending": pending_count(),
        "relabel": dict(_relabel),
    }


def check_key(key: str, session: Any = None) -> None:
    """Проверка ключа запросом списка моделей — квоту генерации не тратит."""
    http = session or requests
    try:
        r = http.get("https://generativelanguage.googleapis.com/v1beta/models",
                     headers={"x-goog-api-key": key}, params={"pageSize": 1}, timeout=15)
    except Exception as exc:
        log.warning("Проверка ключа Gemini: %s", exc)
        raise KeyError_("Нет связи с Google. Проверьте интернет на компьютере с сервером и попробуйте ещё раз.") from exc
    if r.status_code == 429:
        return  # ключ настоящий, просто на минуту кончилась квота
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
    if key.upper().startswith("GEMINI_API_KEY") and "=" in key:
        key = key.split("=", 1)[1]  # вставили строку из .env целиком
    key = key.strip().strip('"').strip("'").strip()
    if len(key) < 20 or any(c.isspace() for c in key):
        raise KeyError_("Это не похоже на ключ Gemini: он длинный, без пробелов и обычно начинается с AIza.")
    if key in settings.gemini_keys:
        raise KeyError_("Этот ключ уже подключён.")
    check_key(key, session)
    _save([*_ui_keys, key])
    return status()


def remove_key(hint: str | None = None) -> dict[str, Any]:
    """Удалить ключ, вставленный на сайте (по последним 4 символам), или все такие ключи."""
    if not _ui_keys:
        raise KeyError_("Ключ задан в настройках сервера — уберите его там.")
    if hint:
        keep = [k for k in _ui_keys if _hint(k) != hint]
        if len(keep) == len(_ui_keys):
            raise KeyError_("Такого ключа на сайте нет.")
    else:
        keep = []
    _save(keep)
    return status()


def test_key() -> dict[str, Any]:
    """Настоящий запрос к ИИ на примере обращения: видно, что ключ работает и как ИИ размечает текст."""
    if not settings.llm_enabled:
        raise KeyError_("Сначала подключите ключ.")
    result = classifier.classify(SAMPLE_TEXT)
    ok = result.classified_by.startswith("gemini")
    return {
        "ok": ok,
        "text": SAMPLE_TEXT,
        "model": result.classified_by.split(":", 1)[-1] if ok else None,
        "department": result.department,
        "topic": result.topic,
        "sentiment": result.sentiment,
        "appeal_type": result.appeal_type,
        "explanation": result.explanation,
        "status": status(),
    }


def start_relabel(limit: int | None = None) -> bool:
    """Переразметить ИИ обращения, которые раньше разобраны по словам. Идёт в фоне."""
    from . import pipeline

    with _lock:
        if _relabel["running"] or not settings.llm_enabled:
            return False
        total = min(pending_count(), limit or settings.llm_max_per_run)
        if not total:
            return False
        _relabel.update(running=True, done=0, total=total)

    def run() -> None:
        try:
            for _ in range(total):
                n = pipeline.reclassify_pending(limit=1)
                if not n:
                    break  # Gemini недоступен — остальное переразметит плановый сбор
                _relabel["done"] += n
        except Exception:
            log.exception("Фоновая переразметка не удалась")
        finally:
            _relabel["running"] = False

    threading.Thread(target=run, name="ai-relabel", daemon=True).start()
    return True
