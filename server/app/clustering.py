"""Объединение схожих обращений в проблемы (ТЗ 3.4.2).

Сходство: одно подразделение, близкое название проблемы (триграммы) и место,
окно 14 дней. Без внешних библиотек — работает и без LLM.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

SIM_THRESHOLD = 0.42
WINDOW_DAYS = 14

_STOP = {"в", "на", "по", "и", "не", "у", "с", "к", "о", "за", "из", "для", "что", "это", "мы", "нас"}


def normalize(text: str | None) -> str:
    t = (text or "").lower().replace("ё", "е")
    t = re.sub(r"[^\wәғқңөұүһі ]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def trigrams(text: str) -> set[str]:
    t = f"  {normalize(text)} "
    return {t[i : i + 3] for i in range(len(t) - 2)} if len(t) > 3 else {t}


def jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def tokens(text: str) -> set[str]:
    return {w[:6] for w in normalize(text).split() if w not in _STOP and len(w) > 2}


def location_key(location: str | None) -> str:
    """«улица Ломова 12» и «ул. Ломова» → «ломова»."""
    t = normalize(location)
    t = re.sub(
        r"\b(ул|улица|улице|улицы|пр|проспект|проспекта|мкр|микрорайон|переулок|пер|дом|д|"
        r"көшесі|даңғылы|шағын|аудан|ауданы|павлодар)\b",
        " ",
        t,
    )
    t = re.sub(r"\b\d+[а-я]?\b", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def similarity(item: dict[str, Any], cluster: dict[str, Any]) -> float:
    if item.get("department") != cluster.get("department"):
        return 0.0
    loc_i, loc_c = location_key(item.get("location")), location_key(cluster.get("location"))
    if loc_i and loc_c and loc_i != loc_c:
        return 0.0  # разные места — разные проблемы
    title_sim = jaccard(trigrams(item.get("problem") or ""), trigrams(cluster.get("title") or ""))
    text_sim = jaccard(tokens(item.get("text") or ""), tokens(cluster.get("sample_text") or ""))
    score = max(title_sim, 0.8 * text_sim)
    if loc_i and loc_i == loc_c:
        score += 0.15
    return min(score, 1.0)


def find_cluster(item: dict[str, Any], candidates: list[dict[str, Any]]) -> dict[str, Any] | None:
    best, best_score = None, 0.0
    for c in candidates:
        s = similarity(item, c)
        if s > best_score:
            best, best_score = c, s
    return best if best_score >= SIM_THRESHOLD else None


def window_start(now: datetime | None = None) -> str:
    now = now or datetime.now(timezone.utc)
    return (now - timedelta(days=WINDOW_DAYS)).isoformat(timespec="seconds")


def new_cluster_id() -> str:
    return "CL-" + uuid.uuid4().hex[:10]


def cluster_title(problem: str | None, location: str | None) -> str:
    title = (problem or "прочее").strip()
    title = title[:1].upper() + title[1:]
    return title
