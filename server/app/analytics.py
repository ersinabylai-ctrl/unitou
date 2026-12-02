"""Фильтры, показатели и агрегаты для дашбордов 1–3 и KPI (ТЗ 3.8.2, 3.8.3)."""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from . import db
from .auth import User, scope_sql
from .config import settings
from .taxonomy import DEPARTMENT_NAMES

KZ_TZ = timezone(timedelta(hours=5))
STALE_DAYS = 3


@dataclass
class Filters:
    days: int = 14
    date_to: str | None = None
    department: str | None = None
    source: str | None = None
    sentiment: str | None = None
    priority: str | None = None
    status: str | None = None
    review: bool = False
    cluster_id: str | None = None
    q: str | None = None
    appeal_type: str | None = None
    language: str | None = None
    direct: str = "include"  # include | only | exclude
    location: str | None = None
    stale: bool = False  # не решены дольше STALE_DAYS
    overdue: bool = False  # срок решения по приоритету истёк

    @classmethod
    def from_query(cls, params: Any) -> "Filters":
        def val(name: str) -> str | None:
            v = params.get(name)
            return v if v not in (None, "", "all") else None

        days = val("days")
        return cls(
            days=int(days) if days and days.lstrip("-").isdigit() else 14,
            date_to=val("date_to"),
            department=val("department"),
            source=val("source"),
            sentiment=val("sentiment"),
            priority=val("priority"),
            status=val("status"),
            review=(params.get("review") in ("1", "true", "yes")),
            cluster_id=val("cluster_id"),
            q=val("q"),
            appeal_type=val("appeal_type"),
            language=val("language"),
            direct=val("direct") or "include",
            location=val("location"),
            stale=(params.get("stale") in ("1", "true", "yes")),
            overdue=(params.get("overdue") in ("1", "true", "yes")),
        )

    def period(self) -> tuple[datetime | None, datetime]:
        end = (
            datetime.fromisoformat(self.date_to).replace(tzinfo=KZ_TZ) + timedelta(days=1)
            if self.date_to
            else datetime.now(timezone.utc)
        )
        if self.days <= 0:
            return None, end
        return end - timedelta(days=self.days), end


def where(f: Filters, user: User, *, with_period: bool = True, shift: timedelta | None = None) -> tuple[str, list[Any]]:
    clauses, params = ["is_relevant = 1"], []
    scope, scope_params = scope_sql(user)
    clauses.append(scope)
    params += scope_params
    if with_period:
        start, end = f.period()
        if shift:
            start = start - shift if start else None
            end = end - shift
        if start:
            clauses.append("published_at >= ?")
            params.append(start.isoformat(timespec="seconds"))
        clauses.append("published_at < ?")
        params.append(end.isoformat(timespec="seconds"))
    for column, value in (
        ("department", f.department),
        ("sentiment", f.sentiment),
        ("priority", f.priority),
        ("cluster_id", f.cluster_id),
        ("appeal_type", f.appeal_type),
        ("language", f.language),
    ):
        if value:
            clauses.append(f"{column} = ?")
            params.append(value)
    if f.source:
        clauses.append("(source_id = ? OR source_name = ?)")
        params += [f.source, f.source]
    if f.status == "done":
        clauses.append("status IN ('Решено','Закрыто')")
    elif f.status == "open":
        clauses.append("status NOT IN ('Решено','Закрыто')")
    elif f.status:
        clauses.append("status = ?")
        params.append(f.status)
    if f.review:
        clauses.append("confidence < ?")
        params.append(settings.review_threshold)
    if f.direct == "only":
        clauses.append("is_direct = 1")
    elif f.direct == "exclude":
        clauses.append("is_direct = 0")
    if f.location:
        clauses.append("location = ?")
        params.append(f.location)
    if f.stale:
        clauses.append("status NOT IN ('Решено','Закрыто') AND published_at < ?")
        params.append((datetime.now(timezone.utc) - timedelta(days=STALE_DAYS)).isoformat(timespec="seconds"))
    if f.overdue:
        from .operations import overdue_sql
        o_sql, o_params = overdue_sql()
        clauses.append(o_sql)
        params += o_params
    if f.q:
        like = f"%{f.q.lower()}%"
        clauses.append(
            "(ulower(text_masked) LIKE ? OR ulower(coalesce(location,'')) LIKE ? OR "
            "ulower(coalesce(problem,'')) LIKE ? OR ulower(id) LIKE ?)"
        )
        params += [like, like, like, like]
    return " AND ".join(clauses), params


def fetch_items(f: Filters, user: User, **kw: Any) -> list[dict[str, Any]]:
    sql, params = where(f, user, **kw)
    return db.query(f"SELECT * FROM items WHERE {sql} ORDER BY published_at DESC", params)


def _hours(a: str | None, b: str | None) -> float | None:
    if not a or not b:
        return None
    try:
        d = datetime.fromisoformat(b) - datetime.fromisoformat(a)
    except ValueError:
        return None
    return max(0.0, d.total_seconds() / 3600)


def _avg(values: list[float | None]) -> float | None:
    vals = [v for v in values if v is not None]
    return round(sum(vals) / len(vals), 1) if vals else None


def summarize(rows: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(rows)
    sentiments = Counter(r["sentiment"] for r in rows)
    resolved = sum(1 for r in rows if r["status"] in ("Решено", "Закрыто"))
    high = sum(1 for r in rows if r["priority"] == "high")
    review = sum(1 for r in rows if float(r["confidence"] or 0) < settings.review_threshold)
    direct = sum(1 for r in rows if r["is_direct"])
    pct = (lambda n: round(100 * n / total, 1) if total else 0.0)
    return {
        "total": total,
        "negative": sentiments.get("negative", 0),
        "neutral": sentiments.get("neutral", 0),
        "positive": sentiments.get("positive", 0),
        "mood": round(pct(sentiments.get("positive", 0)) - pct(sentiments.get("negative", 0))),
        "high": high,
        "high_share": pct(high),
        "resolved": resolved,
        "resolved_share": pct(resolved),
        "review": review,
        "review_share": pct(review),
        "direct": direct,
        "direct_share": pct(direct),
        "avg_transfer_hours": _avg([_hours(r["published_at"], r["transferred_at"]) for r in rows]),
        "avg_resolve_hours": _avg([_hours(r["published_at"], r["resolved_at"]) for r in rows]),
    }


def overview(f: Filters, user: User) -> dict[str, Any]:
    rows = fetch_items(f, user)
    stats = summarize(rows)
    start, end = f.period()
    if start:
        prev = fetch_items(f, user, shift=end - start)
        stats["prev_total"] = len(prev)
        stats["growth"] = round(100 * (len(rows) - len(prev)) / len(prev), 1) if prev else None
        stats["prev_mood"] = summarize(prev)["mood"] if prev else None
    by_day: dict[str, dict[str, int]] = defaultdict(lambda: {"total": 0, "negative": 0, "positive": 0})
    for r in rows:
        day = datetime.fromisoformat(r["published_at"]).astimezone(KZ_TZ).date().isoformat()
        by_day[day]["total"] += 1
        if r["sentiment"] in ("negative", "positive"):
            by_day[day][r["sentiment"]] += 1
    if start:
        d = start.astimezone(KZ_TZ).date()
        while d <= (end - timedelta(seconds=1)).astimezone(KZ_TZ).date():
            by_day.setdefault(d.isoformat(), {"total": 0, "negative": 0, "positive": 0})
            d += timedelta(days=1)
    sources = Counter(r["source_name"] for r in rows)
    locations = Counter(r["location"] for r in rows if r["location"])
    return {
        "stats": stats,
        "by_day": [{"date": k, **v} for k, v in sorted(by_day.items())],
        "by_source": [{"name": k, "total": v} for k, v in sources.most_common()],
        "by_location": [
            {
                "name": k,
                "total": v,
                "negative": sum(1 for r in rows if r["location"] == k and r["sentiment"] == "negative"),
            }
            for k, v in locations.most_common(8)
        ],
        "departments": departments(rows),
        "top_clusters": clusters(f, user, rows=rows)[:5],
        "hot": hot_topics(f, user),
        "todo": todo(f, user),
        "llm": settings.llm_enabled,
        "last_collected": (db.query_one("SELECT max(last_run) AS t FROM sources WHERE last_status = 'ok'") or {}).get("t"),
    }


def todo(f: Filters, user: User) -> dict[str, int]:
    """Что требует действий сотрудника — без учёта выбранного периода."""
    base = Filters(**{**f.__dict__, "days": 0, "date_to": None, "status": None, "priority": None,
                      "review": False, "stale": False, "overdue": False, "cluster_id": None, "q": None})

    def count(**patch: Any) -> int:
        sql, params = where(Filters(**{**base.__dict__, **patch}), user)
        return db.query_one(f"SELECT count(*) AS n FROM items WHERE {sql}", params)["n"]

    return {
        "urgent_new": count(priority="high", status="Новое"),
        "review": count(review=True, status="open"),
        "stale": count(stale=True),
        "overdue": count(overdue=True),
        "stale_days": STALE_DAYS,
    }


def departments(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for name in DEPARTMENT_NAMES:
        sub = [r for r in rows if r["department"] == name]
        s = summarize(sub)
        resolve_h = s["avg_resolve_hours"]
        rating = None
        if sub:
            speed = 1 - min(resolve_h if resolve_h is not None else 168, 168) / 168
            rating = round(100 * (0.6 * s["resolved_share"] / 100 + 0.4 * speed))
        out.append({"name": name, **s, "rating": rating})
    return out


def clusters(f: Filters, user: User, rows: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    rows = rows if rows is not None else fetch_items(f, user)
    groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        if r["cluster_id"]:
            groups[r["cluster_id"]].append(r)
    if not groups:
        return []
    marks = ",".join("?" for _ in groups)
    meta = {c["id"]: c for c in db.query(f"SELECT * FROM clusters WHERE id IN ({marks})", list(groups))}
    now = datetime.now(timezone.utc)
    out = []
    for cid, items in groups.items():
        c = meta.get(cid)
        if not c:
            continue
        last24 = sum(1 for r in items if datetime.fromisoformat(r["published_at"]) >= now - timedelta(hours=24))
        prev24 = sum(
            1 for r in items
            if now - timedelta(hours=48) <= datetime.fromisoformat(r["published_at"]) < now - timedelta(hours=24)
        )
        out.append(
            {
                "id": cid,
                "title": c["title"],
                "summary": c["summary"],
                "department": c["department"],
                "location": c["location"],
                "priority": c["priority"],
                "priority_score": c["priority_score"],
                "priority_reasons": json.loads(c["priority_reasons"] or "[]"),
                "status": c["status"],
                "count": len(items),
                "negative": sum(1 for r in items if r["sentiment"] == "negative"),
                "sources": sorted({r["source_name"] for r in items}),
                "resolved": sum(1 for r in items if r["status"] in ("Решено", "Закрыто")),
                "last_24h": last24,
                "growth_24h": last24 - prev24,
                "first_at": min(r["published_at"] for r in items),
                "last_at": max(r["published_at"] for r in items),
                "links": [r["url"] for r in items if r["url"] and not r["is_direct"]][:5],
            }
        )
    rank = {"high": 3, "medium": 2, "low": 1}
    out.sort(key=lambda c: (rank.get(c["priority"], 0), c["priority_score"], c["count"]), reverse=True)
    return out


def hot_topics(f: Filters, user: User) -> list[dict[str, Any]]:
    """«Горячие темы» за последние 24 часа — независимо от выбранного периода."""
    hot_filters = Filters(**{**f.__dict__, "days": 1, "date_to": None})
    rows = fetch_items(hot_filters, user)
    found = clusters(hot_filters, user, rows=rows)
    found.sort(key=lambda c: (c["count"], c["priority_score"]), reverse=True)
    return found[:5]
