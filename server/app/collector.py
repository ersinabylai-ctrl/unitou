"""Сбор по расписанию и по запросу, журнал сбора (ТЗ 3.1.4, 3.6)."""

from __future__ import annotations

import json
import logging
import threading
import time
from typing import Any, Callable

from . import connectors, db, pipeline
from .classifier import classify, classify_rules
from .config import settings
from .connectors import SourceNotConfigured

log = logging.getLogger("qalapulse.collector")
_run_lock = threading.Lock()


def ensure_sources() -> None:
    with db.tx() as conn:
        for s in connectors.DEFAULT_SOURCES:
            conn.execute(
                "INSERT OR IGNORE INTO sources(id, type, name, url, config, schedule_minutes) "
                "VALUES (?,?,?,?,?,?)",
                (s["id"], s["type"], s["name"], s["url"], json.dumps(s["config"], ensure_ascii=False),
                 settings.collect_interval_minutes),
            )


def run_source(source_id: str, *, session: Any = None, classifier: Callable | None = None) -> dict[str, Any]:
    source = db.query_one("SELECT * FROM sources WHERE id = ?", (source_id,))
    if not source:
        raise KeyError(source_id)
    started = db.now_iso()
    with db.tx() as conn:
        cur = conn.execute(
            "INSERT INTO collection_log(source_id, started_at) VALUES (?, ?)", (source_id, started)
        )
        log_id = cur.lastrowid
    stats = {"fetched": 0, "added": 0, "duplicates": 0, "spam": 0, "error": None}
    budget = [settings.llm_max_per_run]

    def limited(text: str, examples: Any = None):
        # Бесплатная квота Gemini ограничена: сверх лимита — правила, позже переразметка.
        if budget[0] <= 0:
            return classify_rules(text)
        budget[0] -= 1
        return classify(text, examples=examples)

    try:
        raw_items = connectors.build(source, session=session).fetch()
        stats["fetched"] = len(raw_items)
        for raw in raw_items:
            res = pipeline.ingest(raw, classifier=classifier or limited)
            if res.status == "added":
                stats["added"] += 1
            elif res.status == "duplicate":
                stats["duplicates"] += 1
            elif res.status == "spam":
                stats["spam"] += 1
        status = "ok"
    except SourceNotConfigured as exc:
        stats["error"] = str(exc)
        status = "needs_config"
    except Exception as exc:  # ошибки коннекторов видны на дашборде источников
        log.exception("Сбор %s не удался", source_id)
        stats["error"] = str(exc)[:500]
        status = "error"
    finished = db.now_iso()
    with db.tx() as conn:
        conn.execute(
            "UPDATE collection_log SET finished_at=?, fetched=?, added=?, duplicates=?, spam=?, error=? "
            "WHERE id=?",
            (finished, stats["fetched"], stats["added"], stats["duplicates"], stats["spam"],
             stats["error"], log_id),
        )
        conn.execute(
            "UPDATE sources SET last_run=?, last_status=?, last_error=? WHERE id=?",
            (finished, status, stats["error"], source_id),
        )
    return {"source_id": source_id, "status": status, **stats}


def run_all() -> list[dict[str, Any]]:
    if not _run_lock.acquire(blocking=False):
        return []
    try:
        results = []
        for s in db.query("SELECT id FROM sources WHERE enabled = 1 AND type != 'direct'"):
            results.append(run_source(s["id"]))
        pipeline.reclassify_pending(limit=settings.llm_max_per_run)
        pipeline.recompute_all()
        if settings.alert_chat_id:
            try:
                from . import notify
                notify.check_and_notify()
            except Exception:
                log.exception("Ошибка оповещений")
        return results
    finally:
        _run_lock.release()


def _loop(stop: threading.Event) -> None:
    interval = max(5, settings.collect_interval_minutes) * 60
    while not stop.is_set():
        try:
            run_all()
        except Exception:
            log.exception("Ошибка планировщика")
        stop.wait(interval)


def start_scheduler() -> threading.Event | None:
    if not settings.collect_enabled:
        return None
    stop = threading.Event()
    threading.Thread(target=_loop, args=(stop,), daemon=True, name="collector").start()
    return stop


def collect_in_background() -> bool:
    """Запуск сбора по кнопке оператора, не блокируя запрос."""
    if _run_lock.locked():
        return False
    threading.Thread(target=run_all, daemon=True, name="collector-manual").start()
    time.sleep(0.05)
    return True
