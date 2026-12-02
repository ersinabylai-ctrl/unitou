"""Студенческий портал: открытая лента обращений, голоса, публичные ответы и бот-помощник.

Идеи взяты у зарубежных аналогов:
- Unitu (UCL, Westminster): студенты пишут жалобу / вопрос / идею / благодарность, другие голосуют,
  сотрудник отвечает публично, ответ видят все;
- «Вы сказали — мы сделали»: лента решённых обращений с ответом службы;
- Mainstay (Georgia State) и EduBot (Кейптаун): бот отвечает на частые вопросы круглосуточно,
  а если не знает ответа — предлагает оставить обращение.

Каждый пост портала — обычное обращение в общей базе (источник «Студенческий портал»): его разбирает ИИ,
он попадает в проблемы, сроки и отчёты. Студент анонимен: браузер присылает случайный идентификатор,
сервер хранит только его хэш.
"""

from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from . import db, knowledge, pipeline
from .classifier import _extract_json, call_gemini, last_model
from .config import settings
from .masking import mask_pii

log = logging.getLogger("unitou.portal")

KINDS = {
    "issue": ("жалоба", "Проблема"),
    "question": ("вопрос", "Вопрос"),
    "idea": ("предложение", "Идея"),
    "praise": ("благодарность", "Благодарность"),
}
POSTS_PER_HOUR = 5

SCHEMA = """
CREATE TABLE IF NOT EXISTS portal_posts (
    id TEXT PRIMARY KEY,
    item_id TEXT,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    author_hash TEXT,
    votes INTEGER NOT NULL DEFAULT 0,
    reply TEXT,
    replied_by TEXT,
    replied_at TEXT,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS portal_posts_created ON portal_posts(created_at);
CREATE TABLE IF NOT EXISTS portal_votes (
    post_id TEXT NOT NULL,
    voter TEXT NOT NULL,
    PRIMARY KEY (post_id, voter)
);
"""


def ensure_schema() -> None:
    conn = db.get_conn()
    conn.executescript(SCHEMA)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(portal_posts)")}
    if "author_role" not in cols:  # пост преподавателя помечается в ленте
        conn.execute("ALTER TABLE portal_posts ADD COLUMN author_role TEXT")
        conn.commit()


def voter_hash(raw: str | None) -> str:
    raw = (raw or "").strip()[:100]
    if len(raw) < 8:
        return ""
    return hashlib.sha256(f"{settings.secret_key}:portal:{raw}".encode()).hexdigest()[:32]


class PortalError(Exception):
    def __init__(self, status: int, message: str):
        self.status, self.message = status, message


def _row(r: dict[str, Any], me: str = "") -> dict[str, Any]:
    voted = bool(me) and db.query_one(
        "SELECT 1 FROM portal_votes WHERE post_id = ? AND voter = ?", (r["id"], me)) is not None
    return {
        "id": r["id"],
        "kind": r["kind"],
        "text": r["text"],
        "votes": r["votes"],
        "voted": voted,
        "mine": bool(me) and r.get("author_hash") == me,
        "author_role": r.get("author_role") or "student",
        "created_at": r["created_at"],
        "status": r.get("status") or "Новое",
        "department": r.get("department") or "Прочее",
        "location": r.get("location"),
        "reply": r.get("reply"),
        "replied_at": r.get("replied_at"),
        "replied_by": r.get("replied_by"),
        "item_id": r.get("item_id"),
    }


_SELECT = (
    "SELECT p.*, i.status AS status, i.department AS department, i.location AS location "
    "FROM portal_posts p LEFT JOIN items i ON i.id = p.item_id "
)


def list_posts(*, sort: str = "top", kind: str = "", status: str = "", q: str = "", me: str = "",
               department: str = "", limit: int = 60, include_hidden: bool = False) -> list[dict[str, Any]]:
    where, params = ["1=1"], []
    if not include_hidden:
        where.append("p.hidden = 0")
    if kind in KINDS:
        where.append("p.kind = ?")
        params.append(kind)
    if status == "open":
        where.append("COALESCE(i.status, 'Новое') NOT IN ('Решено', 'Закрыто')")
    elif status == "answered":
        where.append("p.reply IS NOT NULL")
    elif status == "done":
        where.append("i.status IN ('Решено', 'Закрыто')")
    if department:
        where.append("i.department = ?")
        params.append(department)
    if q:
        where.append("ulower(p.text) LIKE ?")
        params.append(f"%{q.lower()}%")
    order = "p.votes DESC, p.created_at DESC" if sort == "top" else "p.created_at DESC"
    rows = db.query(f"{_SELECT} WHERE {' AND '.join(where)} ORDER BY {order} LIMIT ?", [*params, min(limit, 200)])
    return [_row(r, me) for r in rows]


def get_post(post_id: str, me: str = "") -> dict[str, Any]:
    r = db.query_one(f"{_SELECT} WHERE p.id = ?", (post_id,))
    if not r:
        raise PortalError(404, "Пост не найден.")
    return _row(r, me)


def create_post(kind: str, text: str, me: str, *, now: datetime | None = None,
                preset: dict[str, Any] | None = None, created_at: str | None = None,
                author_role: str = "student") -> dict[str, Any]:
    if kind not in KINDS:
        raise PortalError(400, "Выберите тип: проблема, вопрос, идея или благодарность.")
    text = (text or "").strip()
    if len(text) < 10:
        raise PortalError(400, "Опишите подробнее — хотя бы одно предложение.")
    if len(text) > 2000:
        raise PortalError(400, "Слишком длинно: до 2000 символов.")
    if not me:
        raise PortalError(400, "Обновите страницу и попробуйте снова.")
    now = now or datetime.now(timezone.utc)
    if not preset:
        hour_ago = (now - timedelta(hours=1)).isoformat(timespec="seconds")
        recent = db.query_one("SELECT COUNT(*) AS n FROM portal_posts WHERE author_hash = ? AND created_at >= ?",
                              (me, hour_ago))
        if recent and recent["n"] >= POSTS_PER_HOUR:
            raise PortalError(429, "Слишком много постов за час. Попробуйте позже.")
    created = created_at or now.isoformat(timespec="seconds")
    raw = pipeline.RawItem(
        source_id="portal", source_type="portal",
        source_name="Портал · преподаватель" if author_role == "teacher" else "Студенческий портал",
        text=text, published_at=created, author=me,
        preset={**({"appeal_type": KINDS[kind][0]} if preset else {}), **(preset or {})},
    )
    if preset:
        raw.skip_content_dedup = True
    res = pipeline.ingest(raw)
    if res.status == "spam":
        raise PortalError(400, "Похоже на рекламу — такой пост не опубликован.")
    if res.status == "duplicate":
        same = db.query_one("SELECT id FROM portal_posts WHERE item_id = ?", (res.item_id,)) if res.item_id else None
        raise PortalError(409, "Такое уже писали — поддержите существующий пост голосом." +
                          (f" ({same['id']})" if same else ""))
    if res.status != "added":
        raise PortalError(400, res.reason or "Не удалось сохранить.")
    with db.tx() as conn:
        # Тип обращения выбрал сам студент; пост портала всегда относится к университету.
        conn.execute("UPDATE items SET appeal_type = ?, is_relevant = 1 WHERE id = ?", (KINDS[kind][0], res.item_id))
    if not db.query_one("SELECT cluster_id FROM items WHERE id = ?", (res.item_id,))["cluster_id"]:
        pipeline.assign_cluster(res.item_id)
    post_id = "P-" + hashlib.sha256(f"{res.item_id}:{created}".encode()).hexdigest()[:8].upper()
    with db.tx() as conn:
        conn.execute(
            "INSERT INTO portal_posts(id, item_id, kind, text, author_hash, votes, created_at, author_role) "
            "VALUES (?,?,?,?,?,0,?,?)",
            (post_id, res.item_id, kind, mask_pii(text, strict=True), me, created, author_role),
        )
    return get_post(post_id, me)


def vote(post_id: str, me: str) -> dict[str, Any]:
    if not me:
        raise PortalError(400, "Обновите страницу и попробуйте снова.")
    post = get_post(post_id, me)
    with db.tx() as conn:
        if post["voted"]:
            conn.execute("DELETE FROM portal_votes WHERE post_id = ? AND voter = ?", (post_id, me))
        else:
            conn.execute("INSERT OR IGNORE INTO portal_votes(post_id, voter) VALUES (?, ?)", (post_id, me))
        n = conn.execute("SELECT COUNT(*) FROM portal_votes WHERE post_id = ?", (post_id,)).fetchone()[0]
        conn.execute("UPDATE portal_posts SET votes = ? WHERE id = ?", (n, post_id))
        if post["item_id"]:
            # Голоса = охват: чем больше студентов поддержали, тем выше приоритет проблемы.
            conn.execute("UPDATE items SET reactions = ? WHERE id = ?", (n, post["item_id"]))
    return get_post(post_id, me)


def set_votes(post_id: str, n: int) -> None:
    """Для демо-набора: голоса без настоящих голосующих."""
    with db.tx() as conn:
        conn.execute("UPDATE portal_posts SET votes = ? WHERE id = ?", (n, post_id))
        conn.execute("UPDATE items SET reactions = ? WHERE id = (SELECT item_id FROM portal_posts WHERE id = ?)",
                     (n, post_id))


def reply(post_id: str, text: str, username: str, *, at: str | None = None) -> dict[str, Any]:
    text = (text or "").strip()
    if len(text) < 3:
        raise PortalError(400, "Напишите ответ.")
    get_post(post_id)
    with db.tx() as conn:
        conn.execute("UPDATE portal_posts SET reply = ?, replied_by = ?, replied_at = ? WHERE id = ?",
                     (text[:2000], username, at or db.now_iso(), post_id))
    return get_post(post_id)


def set_hidden(post_id: str, hidden: bool) -> dict[str, Any]:
    get_post(post_id)
    with db.tx() as conn:
        conn.execute("UPDATE portal_posts SET hidden = ? WHERE id = ?", (1 if hidden else 0, post_id))
    return get_post(post_id)


def stats(days: int = 30, department: str = "") -> dict[str, Any]:
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")
    rows = db.query(f"{_SELECT} WHERE p.hidden = 0 AND p.created_at >= ?" + (" AND i.department = ?" if department else ""),
                    (since, department) if department else (since,))
    hours = []
    for r in rows:
        if r.get("reply") and r.get("replied_at"):
            try:
                d = (datetime.fromisoformat(r["replied_at"]) - datetime.fromisoformat(r["created_at"])).total_seconds()
                hours.append(max(0.0, d / 3600))
            except ValueError:
                pass
    hours.sort()
    themes: dict[str, int] = {}
    problems: dict[str, int] = {}
    for r in rows:
        if r["kind"] in ("issue", "question"):
            themes[r.get("department") or "Прочее"] = themes.get(r.get("department") or "Прочее", 0) + max(1, r["votes"])
    if department:
        for r in db.query(
            "SELECT COALESCE(NULLIF(i.problem, ''), i.topic, 'прочее') AS problem, SUM(MAX(1, p.votes)) AS w "
            "FROM portal_posts p JOIN items i ON i.id = p.item_id WHERE p.hidden = 0 AND p.created_at >= ? "
            "AND i.department = ? AND p.kind IN ('issue', 'question', 'idea') GROUP BY 1 ORDER BY 2 DESC LIMIT 6",
            (since, department)):
            problems[r["problem"]] = r["w"]
    return {
        "days": days,
        "posts": len(rows),
        "answered": sum(1 for r in rows if r.get("reply")),
        "done": sum(1 for r in rows if r.get("status") in ("Решено", "Закрыто")),
        "votes": sum(r["votes"] for r in rows),
        "median_reply_hours": round(hours[len(hours) // 2], 1) if hours else None,
        "themes": [{"department": k, "weight": v} for k, v in sorted(themes.items(), key=lambda kv: -kv[1])[:6]],
        "problems": [{"problem": k, "weight": v} for k, v in problems.items()],
    }


# ---------- бот ----------

BOT_SCHEMA = {
    "type": "object",
    "properties": {
        "answer": {"type": "string"},
        "faq_ids": {"type": "array", "items": {"type": "string"}},
        "known": {"type": "boolean"},
    },
    "required": ["answer", "known"],
}


def ask_bot(question: str) -> dict[str, Any]:
    question = (question or "").strip()[:500]
    if len(question) < 2:
        raise PortalError(400, "Напишите вопрос.")
    hits = knowledge.search(question)
    answer = hits[0]["a"] if hits else (
        "Я пока не знаю точного ответа. Оставьте вопрос на портале — его увидит нужная служба и ответит публично. "
        "Срочно: колл-центр +7 705 118 60 21, Telegram-бот @TOU_FAQ_BOT."
    )
    result = {
        "answer": answer,
        "known": bool(hits),
        "sources": [{"id": h["id"], "q": h["q"], "where": h["where"], "department": h["department"]} for h in hits],
        "mode": "rules",
        "suggest_post": not hits,
        "department": hits[0]["department"] if hits else None,
    }
    if settings.llm_enabled:
        try:
            system = (
                "Ты — помощник студентов Торайгыров университета (Павлодар). Отвечай на языке вопроса "
                "(русский или казахский), коротко (2–4 предложения), ТОЛЬКО по базе знаний ниже: кабинет, часы, "
                "телефон. Ничего не выдумывай: если в базе нет ответа, known=false и посоветуй оставить "
                "обращение на портале. В faq_ids — id использованных записей. Ответ только JSON."
            )
            kb = [{"id": e["id"], "q": e["q"], "a": e["a"]} for e in knowledge.FAQ]
            data = _extract_json(call_gemini(
                f"Вопрос студента: {mask_pii(question, strict=True)}\nБаза знаний (JSON):\n{json.dumps(kb, ensure_ascii=False)}",
                system, schema=BOT_SCHEMA))
            ids = [i for i in data.get("faq_ids", []) if any(e["id"] == i for e in knowledge.FAQ)]
            used = [e for e in knowledge.FAQ if e["id"] in ids] or hits
            known = bool(data.get("known")) and bool(used)
            result.update({
                "answer": str(data.get("answer") or answer),
                "known": known,
                "sources": [{"id": h["id"], "q": h["q"], "where": h["where"], "department": h["department"]} for h in used],
                "mode": f"gemini:{last_model()}",
                "suggest_post": not known,
                "department": used[0]["department"] if used else None,
            })
        except Exception:
            log.warning("Бот: Gemini недоступен, ответ по базе знаний")
            result["mode"] = "rules (Gemini недоступен)"
    return result
