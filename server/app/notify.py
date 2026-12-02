"""Оповещения руководству в Telegram и еженедельный отчёт (ТЗ 3.8.5).

Бот (TELEGRAM_BOT_TOKEN) добавляется в чат руководства, id чата — в ALERT_CHAT_ID.
Тексты Direct и персональные данные в оповещения не попадают (ТЗ 3.8.6): только темы, места и числа.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import requests

from . import assistant, db, operations
from .auth import User
from .config import settings

log = logging.getLogger("qalapulse.notify")
KZ_TZ = timezone(timedelta(hours=5))
SYSTEM = User(username="system", role="admin")
PRIO = {"high": "высокий", "medium": "средний", "low": "низкий"}


def send_telegram(text: str) -> bool:
    if not (settings.telegram_bot_token and settings.alert_chat_id):
        return False
    try:
        r = requests.post(
            f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage",
            json={"chat_id": settings.alert_chat_id, "text": text[:4000], "disable_web_page_preview": True},
            timeout=20,
        )
        r.raise_for_status()
        return True
    except Exception as exc:
        log.warning("Не удалось отправить оповещение: %s", exc)
        return False


def spike_text(s: dict[str, Any]) -> str:
    parts = [f"⚠️ Всплеск жалоб: {s['department']}",
             f"За сутки {s['last_24h']} негативных — в {s['ratio']} раза больше обычного (в среднем {s['daily_avg']} в день)."]
    if s["places"]:
        parts.append("Где: " + ", ".join(s["places"]))
    if s["problems"]:
        parts.append("О чём: " + "; ".join(s["problems"]))
    elif s["keywords"]:
        parts.append("Чаще всего пишут: " + ", ".join(s["keywords"]))
    return "\n".join(parts)


def critical_text(item: dict[str, Any]) -> str:
    what = item.get("problem") or item.get("department")
    where = f" — {item['location']}" if item.get("location") else ""
    src = "личное обращение" if item.get("is_direct") else item.get("source_name")
    return (f"🚨 Срочное обращение ({PRIO.get(item['priority'], '')} приоритет): {what}{where}\n"
            f"Подразделение: {item['department']}. Источник: {src}. "
            f"Срок решения: {int(item['sla_hours'])} ч. Номер: {item['id']}")


def weekly_text() -> str:
    d = assistant.digest(SYSTEM, days=7)
    ops = operations.operations(_filters(7), SYSTEM)
    head = (f"📊 Неделя в университете: отчёт по службам\n"
            f"Открытых обращений: {ops['counts']['open']}, просрочено: {ops['counts']['overdue']}, "
            f"решено за неделю: {ops['resolved_in_period']}"
            + (f", в срок: {ops['sla_met_share']}%" if ops["sla_met_share"] is not None else "") + ".")
    return head + "\n\n" + d["summary"]


def _filters(days: int) -> Any:
    from .analytics import Filters
    return Filters(days=days)


def check_and_notify(send: Callable[[str], bool] = send_telegram, now: datetime | None = None) -> dict[str, int]:
    """Вызывается после каждого сбора. Каждое событие отправляется один раз."""
    now = now or datetime.now(timezone.utc)
    sent = {"spikes": 0, "critical": 0, "weekly": 0}
    today = now.astimezone(KZ_TZ).date().isoformat()
    for s in operations.spikes(SYSTEM, now=now):
        key = f"alert:spike:{s['department']}:{today}"
        if not db.kv_get(key) and send(spike_text(s)):
            db.kv_set(key, now.isoformat())
            sent["spikes"] += 1
    for item in operations.critical(SYSTEM, now=now):
        key = f"alert:item:{item['id']}"
        if not db.kv_get(key) and send(critical_text(item)):
            db.kv_set(key, now.isoformat())
            sent["critical"] += 1
    local = now.astimezone(KZ_TZ)
    week = f"weekly:{local.isocalendar().year}-{local.isocalendar().week}"
    if local.weekday() == 0 and local.hour >= 9 and not db.kv_get(week) and send(weekly_text()):
        db.kv_set(week, now.isoformat())
        sent["weekly"] = 1
    return sent
