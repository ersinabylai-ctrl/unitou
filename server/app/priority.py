"""Расчёт приоритета проблемы (ТЗ 3.4.3) с понятным обоснованием."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable

from .taxonomy import URGENCY_MARKERS

HIGH_THRESHOLD = 62
MEDIUM_THRESHOLD = 35


@dataclass
class PriorityResult:
    level: str
    score: float
    reasons: list[str]


def _parse(ts: str) -> datetime:
    dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _plural(n: int, one: str, few: str, many: str) -> str:
    m10, m100 = n % 10, n % 100
    if m10 == 1 and m100 != 11:
        return one
    if 2 <= m10 <= 4 and not 12 <= m100 <= 14:
        return few
    return many


def urgency_markers(text: str) -> list[str]:
    t = text.lower()
    return [m for m in URGENCY_MARKERS if m in t]


def level_for(score: float) -> str:
    if score >= HIGH_THRESHOLD:
        return "high"
    if score >= MEDIUM_THRESHOLD:
        return "medium"
    return "low"


def compute(items: Iterable[dict[str, Any]], now: datetime | None = None) -> PriorityResult:
    """Приоритет по группе обращений: тональность, объём, рост, охват, срочность, длительность."""
    rows = list(items)
    if not rows:
        return PriorityResult("low", 0.0, [])
    now = now or datetime.now(timezone.utc)
    reasons: list[str] = []
    score = 0.0

    negative = [r for r in rows if r.get("sentiment") == "negative"]
    intensity = max((-float(r.get("sentiment_score") or 0) for r in rows), default=0.0)
    s_tone = 25 * max(0.0, intensity) * (len(negative) / len(rows) if rows else 0)
    if s_tone >= 5:
        reasons.append(f"жалоб {len(negative)} из {len(rows)}" + (", сильное недовольство" if intensity >= 0.7 else ""))
    score += s_tone

    s_volume = 20 * min(len(rows), 10) / 10
    if len(rows) > 1:
        reasons.append(f"{len(rows)} {_plural(len(rows), 'обращение', 'обращения', 'обращений')}")
    score += s_volume

    recent = sum(1 for r in rows if _parse(r["published_at"]) >= now - timedelta(hours=24))
    s_growth = 15 * min(recent, 5) / 5
    if recent >= 2:
        reasons.append(f"+{recent} за сутки")
    score += s_growth

    reach = sum(int(r.get("reactions") or 0) for r in rows)
    s_reach = min(10.0, 10 * math.log10(1 + reach) / 3)
    if reach >= 20:
        reasons.append(f"{reach} реакций и просмотров")
    score += s_reach

    markers = sorted({m for r in rows for m in urgency_markers(r.get("text") or "")})
    if markers:
        score += 18
        reasons.insert(0, "срочно: " + ", ".join(markers[:3]))

    open_rows = [r for r in rows if r.get("status") not in ("Решено", "Закрыто")]
    if open_rows:
        oldest = min(_parse(r["published_at"]) for r in open_rows)
        days = max(0.0, (now - oldest).total_seconds() / 86400)
        s_age = 10 * min(days, 7) / 7
        if days >= 3:
            reasons.append(f"не решено {int(days)} {_plural(int(days), 'день', 'дня', 'дней')}")
        score += s_age

    score = round(min(score, 100.0), 1)
    return PriorityResult(level_for(score), score, reasons or ["одно обращение, признаков срочности нет"])
