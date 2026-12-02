"""Измерение качества классификации на размеченной выборке (ТЗ 3.3.5, критерий приёмки 6).

Использование:
    python scripts/evaluate.py data/eval_set.csv            # Gemini, если задан GEMINI_API_KEY
    python scripts/evaluate.py data/eval_set.csv --rules    # только запасные правила

Формат CSV: text,department,sentiment (UTF-8). Выборка не должна пересекаться с
примерами, которые попадают в подсказку модели.

Собранные сообщения можно разметить вручную в файле id,department,sentiment и проверить по базе:
    python scripts/evaluate.py my_labels.csv --db data/unitou.db
    python scripts/evaluate.py my_labels.csv --db data/unitou.db --stored   # что система уже решила
Цель MVP: тональность ≥ 80 %, подразделение ≥ 75 %.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.classifier import classify, classify_rules  # noqa: E402
from app.config import settings  # noqa: E402

TARGETS = {"sentiment": 0.80, "department": 0.75}


def load(path: Path, db_path: Path | None = None) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig") as fh:
        rows = list(csv.DictReader(fh))
    if db_path:
        import sqlite3
        try:
            from app.crypto import decrypt
        except ImportError:  # старая установка без cryptography — Direct в выборке нет
            def decrypt(v):
                return v
        conn = sqlite3.connect(db_path)
        found = {r[0]: (decrypt(r[1]), r[2], r[3], r[4]) for r in conn.execute(
            "SELECT id, text, department, sentiment, classified_by FROM items")}
        missing = [r["id"] for r in rows if r.get("id") not in found]
        if missing:
            print(f"Нет в базе: {len(missing)} записей — пропущены.")
        rows = [{**r, "text": found[r["id"]][0], "stored_department": found[r["id"]][1],
                 "stored_sentiment": found[r["id"]][2], "stored_by": found[r["id"]][3]}
                for r in rows if r.get("id") in found]
    rows = [r for r in rows if (r.get("text") or "").strip()]
    if not rows:
        raise SystemExit("Пустая выборка.")
    return rows


class _Stored:
    def __init__(self, row: dict[str, str]):
        self.department, self.sentiment = row["stored_department"], row["stored_sentiment"]


def evaluate(rows: list[dict[str, str]], use_rules: bool, delay: float, stored: bool = False) -> dict:
    fn = classify_rules if use_rules else classify
    results = {"department": [], "sentiment": []}
    confusion: dict[str, Counter] = defaultdict(Counter)
    errors = []
    started = time.time()
    for row in rows:
        pred = _Stored(row) if stored else fn(row["text"])
        for field in ("department", "sentiment"):
            gold = row[field].strip()
            got = getattr(pred, field)
            results[field].append(gold == got)
            if field == "department":
                confusion[gold][got] += 1
            if gold != got:
                errors.append({"field": field, "gold": gold, "pred": got, "text": row["text"][:120]})
        if delay and not use_rules and not stored:
            time.sleep(delay)
    elapsed = time.time() - started
    report = {
        "mode": "stored" if stored else ("rules" if use_rules or not settings.llm_enabled else f"gemini:{settings.gemini_model}"),
        "n": len(rows),
        "seconds_per_item": round(elapsed / len(rows), 2),
    }
    for field, oks in results.items():
        acc = sum(oks) / len(oks)
        report[field] = {"accuracy": round(acc, 3), "target": TARGETS[field], "passed": acc >= TARGETS[field]}
    report["department_confusion"] = {g: dict(c) for g, c in confusion.items()}
    report["errors"] = errors[:30]
    return report


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("path", type=Path)
    ap.add_argument("--rules", action="store_true", help="оценить запасной классификатор без LLM")
    ap.add_argument("--delay", type=float, default=0.0, help="пауза между запросами к API, сек")
    ap.add_argument("--json", type=Path, help="сохранить отчёт в JSON")
    ap.add_argument("--db", type=Path, help="база UniTOU: тексты по колонке id")
    ap.add_argument("--stored", action="store_true", help="оценить разметку, уже сохранённую в базе")
    ap.add_argument("--only", choices=["gemini", "rules"], help="с --stored: только записи, размеченные так")
    args = ap.parse_args()
    rows = load(args.path, args.db)
    if args.only:
        rows = [r for r in rows if (r.get("stored_by") or "").startswith(args.only)]
    report = evaluate(rows, args.rules, args.delay, args.stored)
    if args.json:
        args.json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Режим: {report['mode']}, записей: {report['n']}, {report['seconds_per_item']} с/запись")
    for field in ("sentiment", "department"):
        r = report[field]
        mark = "OK" if r["passed"] else "НИЖЕ ЦЕЛИ"
        print(f"{field:11s} точность {r['accuracy']:.1%} (цель {r['target']:.0%}) — {mark}")
    if report["errors"]:
        print("\nПримеры ошибок:")
        for e in report["errors"][:10]:
            print(f"  [{e['field']}] ожидалось {e['gold']}, получено {e['pred']}: {e['text']}")


if __name__ == "__main__":
    main()
