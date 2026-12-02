"""ИИ-ассистент: ответы на вопросы и дайджесты со ссылками на обращения (ТЗ 3.4.5, 3.5.5).

Поиск (retrieval) — по базе с фильтрами из вопроса; ответ — Gemini по найденным
обращениям. Без ключа — сводка по тем же данным без LLM.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from typing import Any

from . import analytics
from .auth import User
from .classifier import _extract_json, call_gemini, last_model
from .clustering import tokens
from .config import settings
from .taxonomy import DEPARTMENTS

ANSWER_SCHEMA = {
    "type": "object",
    "properties": {
        "answer": {"type": "string"},
        "item_ids": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["answer", "item_ids"],
}


def parse_question(question: str) -> analytics.Filters:
    q = question.lower()
    f = analytics.Filters(days=14)
    if re.search(r"сегодня|бүгін|за сутки|24 час", q):
        f.days = 1
    elif re.search(r"недел|апта|7 дн", q):
        f.days = 7
    elif re.search(r"месяц|ай бойы|30 дн", q):
        f.days = 30
    for name, spec in DEPARTMENTS.items():
        if name == "Прочее":
            continue
        if name.lower() in q or any(k in q for k in spec["keywords"][:12] if len(k) >= 4):
            f.department = name
            break
    if re.search(r"негатив|жалоб|недовол|шағым", q):
        f.sentiment = "negative"
    elif re.search(r"позитив|благодар|спасибо|алғыс", q):
        f.sentiment = "positive"
    if re.search(r"срочн|высок|критич|шұғыл", q):
        f.priority = "high"
    if re.search(r"провер|модерац|сомнит", q):
        f.review = True
    if re.search(r"нерешен|не решен|открыт", q):
        f.status = "open"
    district = re.search(r"(?:в районе|районе|мкр\.?|микрорайоне|на улице|ул\.?)\s+([\wА-Яа-яёәғқңөұүһі\-]+)", question)
    if district:
        f.q = district.group(1)
    return f


def _rank(rows: list[dict[str, Any]], question: str) -> list[dict[str, Any]]:
    q_tokens = tokens(question)
    rank = {"high": 3, "medium": 2, "low": 1}

    def score(r: dict[str, Any]) -> tuple:
        overlap = len(q_tokens & tokens(r["text_masked"] + " " + (r["problem"] or "")))
        return (overlap, rank.get(r["priority"], 0), r["published_at"])

    return sorted(rows, key=score, reverse=True)


def _evidence(rows: list[dict[str, Any]], user: User) -> list[dict[str, Any]]:
    out = []
    for r in rows:
        text = r["text_masked"]
        if r["is_direct"] and not user.can_read_direct:
            continue
        out.append({"id": r["id"], "date": r["published_at"][:10], "department": r["department"],
                    "sentiment": r["sentiment"], "priority": r["priority"], "status": r["status"],
                    "location": r["location"] or "", "text": text[:400]})
    return out


def _fallback_answer(rows: list[dict[str, Any]], f: analytics.Filters) -> str:
    if not rows:
        return "По этому вопросу за выбранный период обращений не найдено."
    s = analytics.summarize(rows)
    problems = Counter((r["problem"] or "прочее") for r in rows).most_common(3)
    top = "; ".join(f"«{p}» — {n}" for p, n in problems)
    scope = f" по подразделению «{f.department}»" if f.department else ""
    return (
        f"Найдено {s['total']} обращений{scope} за {f.days or 'всё'} дн. "
        f"Негативных {s['negative']}, высокий приоритет у {s['high']}, решено {s['resolved']}. "
        f"Чаще всего: {top}. (Сводка без LLM: ключ Gemini не подключён.)"
    )


def ask(question: str, user: User, base: analytics.Filters | None = None) -> dict[str, Any]:
    f = parse_question(question)
    if base and base.department and not f.department:
        f.department = base.department
    rows = analytics.fetch_items(f, user)
    if not rows and f.q:
        f.q = None
        rows = analytics.fetch_items(f, user)
    ranked = _rank(rows, question)
    evidence = _evidence(ranked[:40], user)
    answer, ids, mode = _fallback_answer(rows, f), [e["id"] for e in evidence[:5]], "rules"
    if settings.llm_enabled and evidence:
        try:
            system = (
                "Ты — ИИ-ассистент Торайгыров университета. Отвечай по-русски, кратко (3–6 предложений), "
                "только по переданным обращениям студентов. Назови главные проблемы, где они, сколько "
                "обращений, что срочно. Не выдумывай факты. В item_ids перечисли 3–8 id обращений, "
                "на которые опирается ответ. Ответ только JSON."
            )
            stats = analytics.summarize(rows)
            prompt = (
                f"Вопрос: {question}\n"
                f"Всего найдено обращений: {stats['total']}, негативных {stats['negative']}, "
                f"высокий приоритет {stats['high']}, решено {stats['resolved']}.\n"
                f"Обращения (JSON):\n{json.dumps(evidence, ensure_ascii=False)}"
            )
            data = _extract_json(call_gemini(prompt, system, schema=ANSWER_SCHEMA))
            known = {e["id"] for e in evidence}
            cited = [i for i in data.get("item_ids", []) if i in known]
            answer, ids, mode = str(data.get("answer") or answer), cited or ids, f"gemini:{last_model()}"
        except Exception:
            mode = "rules (Gemini недоступен)"
    return {
        "answer": answer,
        "item_ids": ids,
        "filters": {k: v for k, v in f.__dict__.items() if v not in (None, False, "include")},
        "found": len(rows),
        "mode": mode,
    }


def digest(user: User, days: int = 1, department: str | None = None) -> dict[str, Any]:
    """Дайджест за день или неделю по подразделениям (ТЗ 3.4.5)."""
    f = analytics.Filters(days=days, department=department)
    rows = analytics.fetch_items(f, user)
    result = []
    for dep in analytics.departments(rows):
        if not dep["total"]:
            continue
        sub_filters = analytics.Filters(days=days, department=dep["name"])
        top = analytics.clusters(sub_filters, user, rows=[r for r in rows if r["department"] == dep["name"]])[:3]
        result.append({
            "department": dep["name"],
            "total": dep["total"],
            "negative": dep["negative"],
            "high": dep["high"],
            "resolved": dep["resolved"],
            "top_problems": [{"title": c["title"], "count": c["count"], "priority": c["priority"],
                              "location": c["location"]} for c in top],
        })
    summary = None
    if settings.llm_enabled and result:
        try:
            system = ("Ты готовишь утренний дайджест для руководства университета. По-русски, 5–8 коротких пунктов: "
                      "главные проблемы студентов и что требует решения сегодня. Только по данным.")
            summary = call_gemini(json.dumps(result, ensure_ascii=False), system)
        except Exception:
            summary = None
    if not summary:
        lines = [
            f"{d['department']}: {d['total']} обращ., негатив {d['negative']}, срочных {d['high']}"
            + (f"; главное — {d['top_problems'][0]['title'].lower()}" if d["top_problems"] else "")
            for d in sorted(result, key=lambda d: (d["high"], d["total"]), reverse=True)
        ]
        summary = "\n".join(lines) or "За период обращений нет."
    return {"days": days, "departments": result, "summary": summary, "llm": settings.llm_enabled}
