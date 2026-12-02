"""Отчёт по подразделениям в формате Word (DOCX)."""

from __future__ import annotations

import io
from datetime import datetime, timedelta, timezone

from docx import Document
from docx.shared import Pt, RGBColor

from . import assistant, operations
from .analytics import Filters, fetch_items, summarize
from .auth import User

KZ_TZ = timezone(timedelta(hours=5))
PRIO = {"high": "высокий", "medium": "средний", "low": "низкий"}


def build_docx(user: User, days: int = 7) -> bytes:
    f = Filters(days=days)
    stats = summarize(fetch_items(f, user))
    dig = assistant.digest(user, days=days)
    ops = operations.operations(f, user)
    spikes = operations.spikes(user)
    now = datetime.now(KZ_TZ)
    doc = Document()
    style = doc.styles["Normal"]
    style.font.name = "Calibri"
    style.font.size = Pt(11)
    doc.add_heading("UniTOU · Торайгыров университет", level=0)
    period = "за сутки" if days == 1 else "за неделю"
    p = doc.add_paragraph(f"Отчёт по обращениям студентов {period}. Сформирован {now:%d.%m.%Y %H:%M}.")
    p.runs[0].font.color.rgb = RGBColor(0x55, 0x66, 0x60)

    doc.add_heading("Главное", level=1)
    for line in [
        f"Обращений: {stats['total']}, из них жалоб {stats['negative']}, благодарностей {stats['positive']}.",
        f"Настроение студентов: {stats['mood']:+d} (доля благодарностей минус доля жалоб).",
        f"Срочных: {stats['high']} ({stats['high_share']}%). Решено: {stats['resolved']} ({stats['resolved_share']}%).",
        f"В работе сейчас: {ops['counts']['open']}, просрочено: {ops['counts']['overdue']}, "
        f"на ручной проверке: {ops['counts']['review']}.",
    ] + ([f"Решено в срок: {ops['sla_met_share']}%."] if ops["sla_met_share"] is not None else []):
        doc.add_paragraph(line, style="List Bullet")
    for s in spikes:
        doc.add_paragraph(f"Всплеск жалоб: {s['department']} — {s['last_24h']} за сутки, в {s['ratio']} раза больше обычного"
                          + (f" ({', '.join(s['places'])})" if s["places"] else "") + ".", style="List Bullet")

    doc.add_heading("Сводка", level=1)
    for line in (dig["summary"] or "").splitlines():
        if line.strip():
            doc.add_paragraph(line.strip(" -•*"), style="List Bullet")

    doc.add_heading("По подразделениям", level=1)
    table = doc.add_table(rows=1, cols=6)
    table.style = "Light Grid Accent 1"
    for cell, title in zip(table.rows[0].cells, ["Подразделение", "Обращений", "Жалоб", "Срочных", "Решено", "Главная проблема"]):
        cell.text = title
    for d in sorted(dig["departments"], key=lambda d: (d["high"], d["total"]), reverse=True):
        top = d["top_problems"][0] if d["top_problems"] else None
        row = table.add_row().cells
        row[0].text = d["department"]
        row[1].text = str(d["total"])
        row[2].text = str(d["negative"])
        row[3].text = str(d["high"])
        row[4].text = str(d["resolved"])
        row[5].text = (top["title"] + (f" ({top['location']})" if top.get("location") else "")) if top else "—"

    if ops["overdue"]:
        doc.add_heading("Просроченные обращения", level=1)
        for i in ops["overdue"]:
            what = i.get("problem") or i["department"]
            doc.add_paragraph(f"{i['id']} · {i['department']} · {what}"
                              + (f" · {i['location']}" if i.get("location") else "")
                              + f" · приоритет {PRIO.get(i['priority'], '')}, просрочено на {abs(int(i['hours_left'] or 0))} ч",
                              style="List Bullet")

    tail = doc.add_paragraph("Решения системы носят рекомендательный характер. Тексты личных обращений и персональные данные в отчёт не включаются.")
    tail.runs[0].font.size = Pt(9)
    tail.runs[0].font.color.rgb = RGBColor(0x88, 0x93, 0x8f)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
