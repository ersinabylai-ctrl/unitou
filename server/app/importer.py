"""Импорт CSV/XLSX и экспорт CSV/XLSX (ТЗ 3.1.4, 3.5.6)."""

from __future__ import annotations

import csv
import io
from typing import Any, Iterable

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill

from . import pipeline
from .taxonomy import DEPARTMENT_NAMES, PRIORITIES, SENTIMENTS, STATUSES

MAX_ROWS = 5000
REQUIRED = ("text", "source", "date")
OPTIONAL = (
    "id", "url", "department", "location", "sentiment", "priority", "status", "cluster",
    "confidence", "language", "appeal_type", "reactions",
)
DIRECT_MARKERS = ("direct", "приват", "личн")


class ImportError_(ValueError):
    pass


def _rows_from_csv(data: bytes) -> list[dict[str, str]]:
    text = data.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ImportError_("Пустой файл.")
    return [{(k or "").strip().lower(): (v or "").strip() for k, v in row.items()} for row in reader]


def _rows_from_xlsx(data: bytes) -> list[dict[str, str]]:
    wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    ws = wb.active
    it = ws.iter_rows(values_only=True)
    header = [str(h or "").strip().lower() for h in next(it, [])]
    out = []
    for values in it:
        if values is None or all(v in (None, "") for v in values):
            continue
        out.append({h: ("" if v is None else str(v)).strip() for h, v in zip(header, values)})
    return out


def _unescape(value: str) -> str:
    """Снимаем защиту от формул, добавленную при экспорте."""
    if value.startswith("'") and len(value) > 1 and value[1] in "=+-@":
        return value[1:]
    return value


def parse_file(filename: str, data: bytes) -> list[dict[str, str]]:
    if len(data) > 5_000_000:
        raise ImportError_("Максимальный размер файла — 5 МБ.")
    rows = _rows_from_xlsx(data) if filename.lower().endswith(".xlsx") else _rows_from_csv(data)
    if not rows:
        raise ImportError_("В файле нет строк.")
    missing = [c for c in REQUIRED if c not in rows[0]]
    if missing:
        raise ImportError_(f"Нужны колонки text, source, date. Нет: {', '.join(missing)}.")
    if len(rows) > MAX_ROWS:
        raise ImportError_(f"Не более {MAX_ROWS} строк за один импорт.")
    return rows


def to_raw(rows: list[dict[str, str]], *, allow_direct: bool) -> list[pipeline.RawItem]:
    items = []
    for n, r in enumerate(rows, start=2):
        text = _unescape(r.get("text", ""))
        source = r.get("source", "")
        if not text or not source:
            raise ImportError_(f"Строка {n}: нужны текст и источник.")
        is_direct = any(m in source.lower() for m in DIRECT_MARKERS)
        if is_direct and not allow_direct:
            raise ImportError_("Импорт Direct доступен только администратору и аналитику.")
        preset: dict[str, Any] = {}
        if r.get("department"):
            if r["department"] not in DEPARTMENT_NAMES:
                raise ImportError_(f"Строка {n}: неизвестное подразделение «{r['department']}».")
            preset["department"] = r["department"]
        if r.get("sentiment"):
            if r["sentiment"] not in SENTIMENTS:
                raise ImportError_(f"Строка {n}: тональность должна быть negative, neutral или positive.")
            preset["sentiment"] = r["sentiment"]
        if r.get("priority"):
            if r["priority"] not in PRIORITIES:
                raise ImportError_(f"Строка {n}: приоритет должен быть high, medium или low.")
            preset["priority"] = r["priority"]
        if r.get("status"):
            if r["status"] not in STATUSES:
                raise ImportError_(f"Строка {n}: неизвестный статус «{r['status']}».")
            preset["status"] = r["status"]
        for key in ("id", "cluster", "location", "language", "appeal_type"):
            if r.get(key):
                preset[key] = _unescape(r[key])
        if r.get("confidence"):
            try:
                preset["confidence"] = max(0.0, min(1.0, float(r["confidence"])))
            except ValueError:
                raise ImportError_(f"Строка {n}: уверенность — число от 0 до 1.")
        # Разметка без тональности или подразделения — пусть модель определит всё сама.
        if not ("department" in preset and "sentiment" in preset):
            preset = {k: v for k, v in preset.items() if k in ("id", "status", "priority", "cluster")}
        try:
            pipeline.normalize_date(r.get("date", ""))
        except ValueError:
            raise ImportError_(f"Строка {n}: дата в формате ISO, например 2026-10-28T10:00:00+05:00.")
        items.append(
            pipeline.RawItem(
                source_id="import:" + source.lower().replace(" ", "_")[:40],
                source_type="import",
                source_name="Direct (приватное обращение)" if is_direct else source,
                text=text,
                published_at=r["date"],
                url=r.get("url") or None,
                reactions=int(r["reactions"]) if (r.get("reactions") or "").isdigit() else 0,
                is_direct=is_direct,
                location=r.get("location") or None,
                preset=preset,
            )
        )
    return items


EXPORT_COLUMNS = [
    ("id", "ID"), ("published_at", "Дата"), ("source_name", "Источник"), ("url", "Ссылка"),
    ("text", "Текст"), ("language", "Язык"), ("department", "Подразделение"), ("topic", "Тема"),
    ("problem", "Проблема"), ("appeal_type", "Тип"), ("sentiment", "Тональность"),
    ("sentiment_score", "Оценка тональности"), ("confidence", "Уверенность"),
    ("priority", "Приоритет"), ("priority_score", "Балл приоритета"), ("status", "Статус"),
    ("location", "Место"), ("object", "Объект"), ("cluster_id", "Проблема (ID)"),
    ("explanation", "Обоснование ИИ"), ("classified_by", "Кем размечено"),
]


def _safe(value: Any) -> Any:
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@") and not value[:2].lstrip("-").isdigit():
        return "'" + value
    return value


def export_csv(items: Iterable[dict[str, Any]]) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf, quoting=csv.QUOTE_ALL, lineterminator="\r\n")
    # Машинные имена колонок — чтобы файл можно было загрузить обратно без потерь.
    w.writerow(["id", "date", "source", "url", "text", "language", "department", "topic", "problem",
                "appeal_type", "sentiment", "sentiment_score", "confidence", "priority",
                "priority_score", "status", "location", "object", "cluster", "explanation", "classified_by"])
    for it in items:
        row = [it.get(k) for k, _ in EXPORT_COLUMNS]
        row[18] = it.get("cluster_title") or it.get("cluster_id")
        w.writerow([_safe("" if v is None else v) for v in row])
    return ("﻿" + buf.getvalue()).encode("utf-8")


def export_xlsx(items: Iterable[dict[str, Any]], summary: dict[str, Any] | None = None) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Обращения"
    ws.append([label for _, label in EXPORT_COLUMNS])
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="087F6D")
    for it in items:
        ws.append([_safe(it.get(k)) for k, _ in EXPORT_COLUMNS])
    widths = {"A": 16, "B": 22, "C": 24, "D": 30, "E": 70, "G": 22, "I": 26, "T": 60}
    for col, w in widths.items():
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions
    if summary:
        s = wb.create_sheet("Сводка")
        s.append(["Показатель", "Значение"])
        for key, value in summary.items():
            if isinstance(value, (int, float, str)) or value is None:
                s.append([key, value])
        s.column_dimensions["A"].width = 28
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
