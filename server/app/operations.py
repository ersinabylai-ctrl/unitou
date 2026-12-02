"""Работа с обращениями: сроки (SLA), очередь, районы, всплески негатива (ТЗ 3.8.2, дашборды 4, 5, 7; 3.8.5)."""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any

from . import db
from .auth import User, present_item
from .config import settings

DONE = ("Решено", "Закрыто")
# Срок решения от публикации, часы. Настраивается переменными SLA_HIGH_HOURS и т. д.
DUE_SOON_HOURS = 6


def sla_hours() -> dict[str, int]:
    return {"high": settings.sla_high_hours, "medium": settings.sla_medium_hours, "low": settings.sla_low_hours}


def _dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        d = datetime.fromisoformat(value)
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def sla_info(item: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    """Срок по приоритету: сколько осталось или на сколько просрочено."""
    now = now or datetime.now(timezone.utc)
    hours = sla_hours().get(item.get("priority") or "low", settings.sla_low_hours)
    published = _dt(item.get("published_at")) or now
    due = published + timedelta(hours=hours)
    done = item.get("status") in DONE
    finished = _dt(item.get("resolved_at")) if done else None
    left = (due - now).total_seconds() / 3600
    return {
        "sla_hours": hours,
        "due_at": due.isoformat(timespec="seconds"),
        "hours_left": None if done else round(left, 1),
        "overdue": (not done) and left < 0,
        "due_soon": (not done) and 0 <= left <= DUE_SOON_HOURS,
        "met_sla": (finished <= due) if (done and finished) else None,
    }


def overdue_sql(now: datetime | None = None) -> tuple[str, list[Any]]:
    now = now or datetime.now(timezone.utc)
    parts, params = [], []
    for prio, hours in sla_hours().items():
        parts.append("(priority = ? AND published_at < ?)")
        params += [prio, (now - timedelta(hours=hours)).isoformat(timespec="seconds")]
    return f"status NOT IN ('Решено','Закрыто') AND ({' OR '.join(parts)})", params


def _rows(where_sql: str, params: list[Any]) -> list[dict[str, Any]]:
    return db.query(f"SELECT * FROM items WHERE {where_sql}", params)


def operations(f: Any, user: User) -> dict[str, Any]:
    """Дашборд 7: очередь на проверку, новые, просроченные, нагрузка подразделений, соблюдение сроков."""
    from .analytics import Filters, where

    now = datetime.now(timezone.utc)
    open_f = Filters(**{**f.__dict__, "days": 0, "date_to": None, "status": "open", "review": False,
                        "stale": False, "overdue": False})
    sql, params = where(open_f, user)
    open_rows = _rows(sql, params)
    info = {r["id"]: sla_info(r, now) for r in open_rows}
    overdue = sorted((r for r in open_rows if info[r["id"]]["overdue"]), key=lambda r: info[r["id"]]["hours_left"])
    soon = sorted((r for r in open_rows if info[r["id"]]["due_soon"]), key=lambda r: info[r["id"]]["hours_left"])

    period_sql, period_params = where(Filters(**{**f.__dict__, "status": "done"}), user)
    done_rows = _rows(period_sql, period_params)
    met = [sla_info(r, now)["met_sla"] for r in done_rows]
    met = [m for m in met if m is not None]

    by_dep: dict[str, dict[str, Any]] = defaultdict(lambda: {"open": 0, "new": 0, "overdue": 0, "review": 0})
    for r in open_rows:
        d = by_dep[r["department"]]
        d["open"] += 1
        d["new"] += r["status"] == "Новое"
        d["overdue"] += info[r["id"]]["overdue"]
        d["review"] += float(r["confidence"] or 0) < settings.review_threshold
    deps = sorted(({"name": k, **v} for k, v in by_dep.items()), key=lambda d: (d["overdue"], d["open"]), reverse=True)

    def card(r: dict[str, Any]) -> dict[str, Any]:
        return {**present_item(r, user), **info[r["id"]]}

    return {
        "sla_hours": sla_hours(),
        "counts": {
            "open": len(open_rows),
            "new": sum(1 for r in open_rows if r["status"] == "Новое"),
            "review": sum(1 for r in open_rows if float(r["confidence"] or 0) < settings.review_threshold),
            "overdue": len(overdue),
            "due_soon": len(soon),
        },
        "sla_met_share": round(100 * sum(met) / len(met), 1) if met else None,
        "resolved_in_period": len(done_rows),
        "departments": deps,
        "overdue": [card(r) for r in overdue[:10]],
        "due_soon": [card(r) for r in soon[:10]],
    }


# ---------- Дашборд 4: районы и места ----------

_DISTRICT = re.compile(r"(общежити|корпус|кампус|жатақхана|ғимарат)", re.IGNORECASE)


def places(f: Any, user: User) -> dict[str, Any]:
    """Тепловая карта мест: строки — районы и адреса, столбцы — подразделения (темы)."""
    from .analytics import fetch_items

    rows = [r for r in fetch_items(f, user) if r["location"] and r["location"] not in ("Павлодар", "Университет")]
    groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        groups[r["location"]].append(r)
    deps = Counter(r["department"] for r in rows)
    columns = [d for d, _ in deps.most_common(8)]
    out = []
    for name, items in groups.items():
        neg = sum(1 for r in items if r["sentiment"] == "negative")
        by_dep = Counter(r["department"] for r in items)
        out.append({
            "name": name,
            "kind": "district" if _DISTRICT.search(name) else "address",
            "total": len(items),
            "negative": neg,
            "negative_share": round(100 * neg / len(items)),
            "high": sum(1 for r in items if r["priority"] == "high" and r["status"] not in DONE),
            "open": sum(1 for r in items if r["status"] not in DONE),
            "top_department": by_dep.most_common(1)[0][0],
            "cells": {d: by_dep.get(d, 0) for d in columns},
        })
    out.sort(key=lambda p: (p["total"], p["negative"]), reverse=True)
    return {
        "columns": columns,
        "places": out[:30],
        "districts": [p for p in out if p["kind"] == "district"],
        "without_place": sum(1 for r in fetch_items(f, user) if not r["location"] or r["location"] in ("Павлодар", "Университет")),
    }


# ---------- Дашборд 5 и 3.8.5: всплески негатива и критические обращения ----------

_STOP = set(
    "и в во на не что это как по за от до из у к о об с со а но же ли бы то так мы вы они он она оно его её их "
    "уже еще ещё очень там тут где когда кто нет есть был была были будет все всё весь вся наш наши ваш "
    "для при под над без про через после перед или либо также тоже только просто опять снова почему "
    "павлодар павлодаре павлодара университет университета университете студенты студентов корпусе корпус общежитии общежитие день дня "
    "просим просят прошу просьба проверить проверьте работают работает работать появятся появился получается "
    "вечером утром ночью сегодня вчера неделю неделе неделя месяц месяца снова опять можно нужно надо сделать "
    "делать сделайте сильный сильно части часть качество примите меры который которые которая этого этой этом "
    "около возле рядом всего никто ничего никак давно долго постоянно каждый каждую".split()
)


def _keywords(texts: list[str], n: int = 5) -> list[str]:
    words = Counter()
    for t in texts:
        seen = set()
        for w in re.findall(r"[а-яёәғқңөұүһі]{4,}", t.lower()):
            if w not in _STOP and w not in seen:
                words[w] += 1
                seen.add(w)
    return [w for w, c in words.most_common(n) if c >= 2]


def spikes(user: User, now: datetime | None = None) -> list[dict[str, Any]]:
    """Резкий рост негатива: последние сутки против среднего за 7 предыдущих дней, по подразделениям."""
    from .auth import scope_sql

    now = now or datetime.now(timezone.utc)
    scope, sp = scope_sql(user)
    start = (now - timedelta(days=8)).isoformat(timespec="seconds")
    rows = db.query(
        f"SELECT * FROM items WHERE is_relevant = 1 AND {scope} AND sentiment = 'negative' AND published_at >= ?",
        [*sp, start],
    )
    day_ago = now - timedelta(hours=24)
    recent: dict[str, list[dict[str, Any]]] = defaultdict(list)
    before: Counter = Counter()
    for r in rows:
        if (_dt(r["published_at"]) or now) >= day_ago:
            recent[r["department"]].append(r)
        else:
            before[r["department"]] += 1
    out = []
    for dep, items in recent.items():
        avg = before.get(dep, 0) / 7
        ratio = len(items) / max(avg, 0.5)
        if len(items) >= settings.spike_min_count and ratio >= settings.spike_ratio:
            places = Counter(r["location"] for r in items if r["location"] and r["location"] not in ("Павлодар", "Университет"))
            problems = Counter(r["problem"] for r in items if r["problem"])
            out.append({
                "department": dep,
                "last_24h": len(items),
                "daily_avg": round(avg, 1),
                "ratio": round(ratio, 1),
                "places": [p for p, _ in places.most_common(3)],
                "problems": [p for p, _ in problems.most_common(3)],
                "keywords": _keywords([r["text_masked"] for r in items]),
            })
    out.sort(key=lambda s: (s["ratio"], s["last_24h"]), reverse=True)
    return out


def critical(user: User, hours: int = 24, now: datetime | None = None) -> list[dict[str, Any]]:
    """Обращения высокого приоритета с маркерами срочности (авария, нет воды/тепла, дети) за последние часы."""
    from .auth import scope_sql

    now = now or datetime.now(timezone.utc)
    scope, sp = scope_sql(user)
    rows = db.query(
        f"SELECT * FROM items WHERE is_relevant = 1 AND {scope} AND priority = 'high' "
        f"AND priority_reasons LIKE '%срочно%' AND status NOT IN ('Решено','Закрыто') AND published_at >= ? "
        f"ORDER BY priority_score DESC, published_at DESC LIMIT 20",
        [*sp, (now - timedelta(hours=hours)).isoformat(timespec="seconds")],
    )
    return [{**present_item(r, user), **sla_info(r, now)} for r in rows]


def alerts(user: User) -> dict[str, Any]:
    return {
        "spikes": spikes(user),
        "critical": critical(user),
        "telegram": bool(settings.telegram_bot_token and settings.alert_chat_id),
    }


# ---------- Дашборд 5: тональность и динамика ----------

def sentiment_dashboard(f: Any, user: User) -> dict[str, Any]:
    """Настроение по дням, сравнение с прошлым периодом по подразделениям, облако слов жалоб, всплески."""
    from .analytics import KZ_TZ, fetch_items, summarize

    rows = fetch_items(f, user)
    start, end = f.period()
    prev = fetch_items(f, user, shift=end - start) if start else []
    by_day: dict[str, Counter] = defaultdict(Counter)
    for r in rows:
        day = (_dt(r["published_at"]) or end).astimezone(KZ_TZ).date().isoformat()
        by_day[day][r["sentiment"]] += 1
    days = []
    for d in sorted(by_day):
        c = by_day[d]
        total = sum(c.values())
        days.append({"date": d, "total": total, "negative": c["negative"], "positive": c["positive"],
                     "mood": round(100 * (c["positive"] - c["negative"]) / total) if total else 0})
    deps_now: dict[str, list] = defaultdict(list)
    deps_prev: dict[str, list] = defaultdict(list)
    for r in rows:
        deps_now[r["department"]].append(r)
    for r in prev:
        deps_prev[r["department"]].append(r)
    compare = []
    for name in sorted(set(deps_now) | set(deps_prev)):
        a, b = summarize(deps_now.get(name, [])), summarize(deps_prev.get(name, []))
        compare.append({"department": name, "total": a["total"], "prev_total": b["total"],
                        "negative": a["negative"], "prev_negative": b["negative"],
                        "mood": a["mood"] if a["total"] else None, "prev_mood": b["mood"] if b["total"] else None})
    compare.sort(key=lambda x: (x["negative"] - x["prev_negative"]), reverse=True)
    neg_texts = [r["text_masked"] for r in rows if r["sentiment"] == "negative" and not r["is_direct"]]
    words = Counter()
    for t in neg_texts:
        seen = set()
        for w in re.findall(r"[а-яёәғқңөұүһі]{4,}", t.lower()):
            if w not in _STOP and w not in seen:
                words[w] += 1
                seen.add(w)
    topics = Counter(r["problem"] for r in rows if r["problem"] and r["sentiment"] == "negative")
    return {
        "days": days,
        "now": summarize(rows),
        "prev": summarize(prev) if prev else None,
        "departments": compare,
        "words": [{"word": w, "count": c} for w, c in words.most_common(40) if c >= 2],
        "topics": [{"name": t, "count": c} for t, c in topics.most_common(12)],
        "spikes": spikes(user),
    }
