"""Конвейер обработки: дедупликация → спам → маскирование → классификация →
сохранение → группировка → приоритет (ТЗ 3.1.5, 3.2–3.4, 3.7.3)."""

from __future__ import annotations

import hashlib
import json
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable

from . import clustering, db, priority
from .classifier import Classification, classify
from .config import settings
from .crypto import decrypt, encrypt, is_encrypted
from .masking import mask_pii, pseudonymize


@dataclass
class RawItem:
    source_id: str
    source_type: str
    source_name: str
    text: str
    published_at: str
    external_id: str | None = None
    url: str | None = None
    author: str | None = None
    reactions: int = 0
    is_direct: bool = False
    location: str | None = None
    skip_content_dedup: bool = False  # демо-шаблоны намеренно повторяются
    # Предустановленные поля (импорт с разметкой, демо-набор); None — определить автоматически.
    preset: dict[str, Any] = field(default_factory=dict)


@dataclass
class IngestResult:
    status: str  # added | duplicate | spam | invalid
    item_id: str | None = None
    reason: str = ""


def _hash(*parts: str) -> str:
    return hashlib.sha256("\u0000".join(parts).encode("utf-8")).hexdigest()[:32]


def content_hash(text: str) -> str:
    return _hash(clustering.normalize(text))


def normalize_date(value: str) -> str:
    dt = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat(timespec="seconds")


def correction_examples(limit: int = 8) -> list[dict[str, str]]:
    """Последние исправления сотрудников — примеры для подсказки модели (ТЗ 3.2.5)."""
    rows = db.query(
        "SELECT h.field, h.new_value, i.text_masked FROM item_history h "
        "JOIN items i ON i.id = h.item_id "
        "WHERE h.field IN ('department','sentiment') ORDER BY h.id DESC LIMIT ?",
        (limit,),
    )
    return [{"field": r["field"], "value": r["new_value"], "text": r["text_masked"]} for r in rows]


def ingest(
    raw: RawItem,
    classifier: Callable[..., Classification] = classify,
) -> IngestResult:
    text = (raw.text or "").strip()
    if len(text) < 3:
        return IngestResult("invalid", reason="пустой текст")
    try:
        published = normalize_date(raw.published_at)
    except (ValueError, AttributeError):
        return IngestResult("invalid", reason="неверная дата")

    dedup = _hash(raw.source_id, raw.external_id) if raw.external_id else _hash(
        raw.source_id, published, clustering.normalize(text)
    )
    chash = content_hash(text)
    if db.query_one("SELECT id FROM items WHERE dedup_key = ?", (dedup,)):
        return IngestResult("duplicate", reason="уже собрано")
    if not raw.skip_content_dedup and len(clustering.normalize(text)) >= 40 and db.query_one(
        "SELECT id FROM items WHERE content_hash = ?", (chash,)
    ):
        return IngestResult("duplicate", reason="такой же текст из другого источника (репост)")

    preset = raw.preset or {}
    if preset.get("id") and db.query_one("SELECT id FROM items WHERE id = ?", (preset["id"],)):
        return IngestResult("duplicate", reason="запись с таким ID уже есть")
    if preset.get("department") and preset.get("sentiment"):
        result = Classification(
            department=preset["department"],
            topic=preset.get("topic", ""),
            problem=preset.get("problem") or preset.get("cluster") or "",
            appeal_type=preset.get("appeal_type", "информация"),
            sentiment=preset["sentiment"],
            sentiment_score=float(preset.get("sentiment_score", {"negative": -0.6, "positive": 0.6}.get(preset["sentiment"], 0))),
            confidence=float(preset.get("confidence", 0.9)),
            language=preset.get("language") or ("KZ" if any(c in text for c in "әғқңөұүһі") else "RU"),
            location=preset.get("location") or raw.location,
            object=preset.get("object"),
            explanation=preset.get("explanation", "Разметка из загруженного файла."),
            classified_by=preset.get("classified_by", "import"),
        )
    else:
        result = classifier(text, examples=correction_examples())

    if result.is_spam:
        return IngestResult("spam", reason="реклама или спам")

    item_id = preset.get("id") or ("TOU-" + uuid.uuid4().hex[:10].upper())
    now = db.now_iso()
    status = preset.get("status") or "Новое"
    masked = mask_pii(text, strict=raw.is_direct)
    row = {
        "id": item_id,
        "source_id": raw.source_id,
        "source_type": "direct" if raw.is_direct else raw.source_type,
        "source_name": raw.source_name,
        "external_id": raw.external_id,
        "url": raw.url,
        "text": encrypt(text) if raw.is_direct else text,
        "text_masked": masked,
        "published_at": published,
        "collected_at": now,
        "author_hash": pseudonymize(raw.author),
        "language": result.language,
        "location": result.location or raw.location,
        "object": result.object,
        "reactions": int(raw.reactions or 0),
        "is_direct": 1 if raw.is_direct else 0,
        "is_spam": 0,
        "is_relevant": 1 if result.is_relevant else 0,
        "dedup_key": dedup,
        "content_hash": chash,
        "department": result.department,
        "topic": result.topic,
        "problem": result.problem,
        "appeal_type": result.appeal_type,
        "sentiment": result.sentiment,
        "sentiment_score": result.sentiment_score,
        "confidence": result.confidence,
        "explanation": result.explanation,
        "classified_by": result.classified_by,
        "priority": preset.get("priority") or "low",
        "priority_manual": 1 if preset.get("priority") else 0,
        "status": status,
        "transferred_at": preset.get("transferred_at") or (now if status != "Новое" else None),
        "resolved_at": preset.get("resolved_at") or (now if status in ("Решено", "Закрыто") else None),
        "updated_at": now,
    }
    cols = ", ".join(row)
    marks = ", ".join("?" for _ in row)
    with db.tx() as conn:
        conn.execute(f"INSERT INTO items ({cols}) VALUES ({marks})", tuple(row.values()))
    if row["is_relevant"]:
        assign_cluster(item_id, preset_title=preset.get("cluster"))
    return IngestResult("added", item_id=item_id)


def assign_cluster(item_id: str, preset_title: str | None = None) -> str:
    item = db.query_one("SELECT * FROM items WHERE id = ?", (item_id,))
    assert item is not None
    candidates = db.query(
        "SELECT c.*, (SELECT text_masked FROM items WHERE cluster_id = c.id ORDER BY published_at DESC LIMIT 1) "
        "AS sample_text FROM clusters c WHERE c.department = ? AND c.updated_at >= ?",
        (item["department"], clustering.window_start()),
    )
    probe = dict(item)
    probe["text"] = item["text_masked"]
    if preset_title:
        probe["problem"] = preset_title
        match = next(
            (c for c in candidates
             if c["title"].lower() == preset_title.lower()
             and clustering.location_key(c["location"]) == clustering.location_key(item["location"])),
            None,
        )
    else:
        match = clustering.find_cluster(probe, candidates)
    now = db.now_iso()
    with db.tx() as conn:
        if match:
            cluster_id = match["id"]
            conn.execute("UPDATE clusters SET updated_at = ? WHERE id = ?", (now, cluster_id))
        else:
            cluster_id = clustering.new_cluster_id()
            conn.execute(
                "INSERT INTO clusters(id, title, department, location, created_at, updated_at) "
                "VALUES (?,?,?,?,?,?)",
                (
                    cluster_id,
                    clustering.cluster_title(preset_title or item["problem"], item["location"]),
                    item["department"],
                    item["location"],
                    now,
                    now,
                ),
            )
        conn.execute("UPDATE items SET cluster_id = ? WHERE id = ?", (cluster_id, item_id))
    recompute_cluster(cluster_id)
    return cluster_id


def recompute_cluster(cluster_id: str, now: datetime | None = None) -> None:
    rows = db.query("SELECT * FROM items WHERE cluster_id = ?", (cluster_id,))
    if not rows:
        with db.tx() as conn:
            conn.execute("DELETE FROM clusters WHERE id = ?", (cluster_id,))
        return
    result = priority.compute(rows, now=now)
    negative = sum(1 for r in rows if r["sentiment"] == "negative")
    sources = len({r["source_name"] for r in rows})
    open_count = sum(1 for r in rows if r["status"] not in ("Решено", "Закрыто"))
    summary = (
        f"{len(rows)} обращ., негативных {negative}, источников {sources}, нерешённых {open_count}."
    )
    statuses = {r["status"] for r in rows}
    if open_count == 0:
        status = "Решено"
    elif "В работе" in statuses:
        status = "В работе"
    elif "Передано" in statuses:
        status = "Передано"
    else:
        status = "Новое"
    reasons = json.dumps(result.reasons, ensure_ascii=False)
    with db.tx() as conn:
        conn.execute(
            "UPDATE clusters SET priority = ?, priority_score = ?, priority_reasons = ?, summary = ?, "
            "status = ? WHERE id = ?",
            (result.level, result.score, reasons, summary, status, cluster_id),
        )
        conn.execute(
            "UPDATE items SET priority = ?, priority_score = ?, priority_reasons = ? "
            "WHERE cluster_id = ? AND priority_manual = 0",
            (result.level, result.score, reasons, cluster_id),
        )


def recompute_all(now: datetime | None = None) -> None:
    for row in db.query("SELECT id FROM clusters"):
        recompute_cluster(row["id"], now=now)


def reclassify_pending(limit: int = 15, classifier: Callable[..., Classification] = classify) -> int:
    """Повторная ИИ-разметка записей, которые получили правила из-за сбоя или лимита Gemini."""
    if not settings.llm_enabled:
        return 0
    rows = db.query(
        "SELECT * FROM items WHERE classified_by = 'rules' ORDER BY published_at DESC LIMIT ?", (limit,)
    )
    done = 0
    for item in rows:
        result = classifier(decrypt(item["text"]), examples=correction_examples())
        if not result.classified_by.startswith("gemini"):
            break  # Gemini всё ещё недоступен — попробуем при следующем сборе
        old_cluster = item["cluster_id"]
        with db.tx() as conn:
            conn.execute(
                "UPDATE items SET department=?, topic=?, problem=?, appeal_type=?, sentiment=?, "
                "sentiment_score=?, confidence=?, language=?, location=coalesce(?, location), "
                "object=coalesce(?, object), explanation=?, classified_by=?, is_relevant=?, "
                "is_spam=?, updated_at=? WHERE id=?",
                (result.department, result.topic, result.problem, result.appeal_type, result.sentiment,
                 result.sentiment_score, result.confidence, result.language, result.location,
                 result.object, result.explanation, result.classified_by,
                 1 if result.is_relevant and not result.is_spam else 0, 1 if result.is_spam else 0,
                 db.now_iso(), item["id"]),
            )
        if result.is_relevant and not result.is_spam:
            if result.department != item["department"] or not old_cluster:
                assign_cluster(item["id"])
        else:
            with db.tx() as conn:
                conn.execute("UPDATE items SET cluster_id = NULL WHERE id = ?", (item["id"],))
        if old_cluster:
            recompute_cluster(old_cluster)
        done += 1
    return done


def encrypt_existing_direct() -> int:
    """Шифрует исходные тексты Direct, сохранённые до включения шифрования."""
    rows = db.query("SELECT id, text FROM items WHERE is_direct = 1")
    todo = [r for r in rows if not is_encrypted(r["text"])]
    with db.tx() as conn:
        for r in todo:
            conn.execute("UPDATE items SET text = ? WHERE id = ?", (encrypt(r["text"]), r["id"]))
    return len(todo)
