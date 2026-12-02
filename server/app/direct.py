"""Direct: обращения студентов в официальный Telegram-бот университета.

Только сообщения, отправленные самому боту (Bot API). Чужая переписка недоступна
и не обрабатывается (ТЗ 3.7.6). Для демонстрации подходит тестовый бот от @BotFather.
"""

from __future__ import annotations

import logging
import threading
from datetime import datetime, timedelta, timezone
from typing import Any

import requests

from . import db, pipeline
from .config import settings

log = logging.getLogger("qalapulse.direct")
SOURCE_ID = "direct_tg"
ACK_TEXT = (
    "Спасибо! Ваше обращение принято и будет передано в профильное подразделение. "
    "Өтінішіңіз қабылданды."
)


def ensure_source() -> None:
    with db.tx() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO sources(id, type, name, url, config, enabled) VALUES (?,?,?,?,?,?)",
            (SOURCE_ID, "direct", "Direct · Telegram-бот университета", None, "{}",
             1 if settings.telegram_bot_token else 0),
        )
        if settings.telegram_bot_token:
            conn.execute("UPDATE sources SET enabled = 1 WHERE id = ?", (SOURCE_ID,))


def _api(method: str, **payload: Any) -> dict[str, Any]:
    url = f"https://api.telegram.org/bot{settings.telegram_bot_token}/{method}"
    resp = requests.post(url, json=payload, timeout=35)
    resp.raise_for_status()
    return resp.json()


def handle_update(update: dict[str, Any], *, send_ack: bool | None = None) -> pipeline.IngestResult | None:
    msg = update.get("message") or update.get("edited_message")
    if not msg or not msg.get("text") or msg.get("chat", {}).get("type") != "private":
        return None
    text = msg["text"]
    if text.startswith("/start"):
        if settings.telegram_bot_token:
            _safe_send(msg["chat"]["id"], "Здравствуйте! Опишите проблему одним сообщением: что и где случилось.")
        return None
    published = datetime.fromtimestamp(int(msg.get("date", 0)), tz=timezone.utc).isoformat()
    raw = pipeline.RawItem(
        source_id=SOURCE_ID,
        source_type="direct",
        source_name="Direct (приватное обращение)",
        text=text,
        published_at=published,
        external_id=f"{msg['chat']['id']}:{msg['message_id']}",
        author=str(msg.get("from", {}).get("id")),
        is_direct=True,
    )
    result = pipeline.ingest(raw)
    if result.status == "added" and result.item_id:
        save_contact(result.item_id, "telegram", str(msg["chat"]["id"]))
    ack = settings.direct_auto_ack if send_ack is None else send_ack
    if ack and result.status == "added" and settings.telegram_bot_token:
        _safe_send(msg["chat"]["id"], ACK_TEXT)
    return result


def _safe_send(chat_id: int, text: str) -> None:
    try:
        _api("sendMessage", chat_id=chat_id, text=text)
    except Exception as exc:
        log.warning("Не удалось отправить ответ в Telegram: %s", exc)


def _poll(stop: threading.Event) -> None:
    offset = int(db.kv_get("tg_offset", "0") or 0)
    while not stop.is_set():
        try:
            data = _api("getUpdates", offset=offset, timeout=25, allowed_updates=["message"])
            for upd in data.get("result", []):
                offset = max(offset, int(upd["update_id"]) + 1)
                handle_update(upd)
                db.kv_set("tg_offset", str(offset))
        except Exception as exc:
            log.warning("Ошибка опроса Telegram: %s", exc)
            stop.wait(10)


def start_polling() -> threading.Event | None:
    """Long polling, если вебхук не настроен. Достаточно TELEGRAM_BOT_TOKEN в .env."""
    if not settings.telegram_bot_token or settings.telegram_webhook_secret:
        return None
    stop = threading.Event()
    threading.Thread(target=_poll, args=(stop,), daemon=True, name="tg-direct").start()
    return stop


def purge_expired(now: datetime | None = None) -> int:
    """Более короткий срок хранения Direct (ТЗ 3.7.4)."""
    now = now or datetime.now(timezone.utc)
    cutoff = (now - timedelta(days=settings.direct_retention_days)).isoformat(timespec="seconds")
    rows = db.query("SELECT id, cluster_id FROM items WHERE is_direct = 1 AND published_at < ?", (cutoff,))
    with db.tx() as conn:
        for r in rows:
            conn.execute("DELETE FROM direct_contacts WHERE item_id = ?", (r["id"],))
            conn.execute("DELETE FROM item_history WHERE item_id = ?", (r["id"],))
            conn.execute("DELETE FROM items WHERE id = ?", (r["id"],))
    for cid in {r["cluster_id"] for r in rows if r["cluster_id"]}:
        pipeline.recompute_cluster(cid)
    return len(rows)


# ---------- WhatsApp Business Cloud API (сообщения на официальный номер университета) ----------

WA_SOURCE_ID = "direct_whatsapp"


def ensure_whatsapp_source() -> None:
    with db.tx() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO sources(id, type, name, url, config, enabled) VALUES (?,?,?,?,?,?)",
            (WA_SOURCE_ID, "direct", "Direct · WhatsApp университета", None, "{}",
             1 if settings.whatsapp_access_token else 0),
        )
        if settings.whatsapp_access_token:
            conn.execute("UPDATE sources SET enabled = 1 WHERE id = ?", (WA_SOURCE_ID,))


def verify_whatsapp_signature(body: bytes, header: str | None) -> bool:
    """Подпись Meta X-Hub-Signature-256 — проверяется, если задан WHATSAPP_APP_SECRET."""
    import hashlib
    import hmac
    import os

    secret = os.environ.get("WHATSAPP_APP_SECRET", "").strip()
    if not secret:
        return True
    expected = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header or "")


def handle_whatsapp(payload: dict[str, Any], *, send_ack: bool | None = None) -> list[pipeline.IngestResult]:
    results = []
    for entry in payload.get("entry", []):
        for change in entry.get("changes", []):
            value = change.get("value", {})
            for msg in value.get("messages", []) or []:
                if msg.get("type") != "text":
                    continue
                published = datetime.fromtimestamp(int(msg.get("timestamp", 0)), tz=timezone.utc).isoformat()
                raw = pipeline.RawItem(
                    source_id=WA_SOURCE_ID,
                    source_type="direct",
                    source_name="Direct (приватное обращение)",
                    text=msg.get("text", {}).get("body", ""),
                    published_at=published,
                    external_id=f"wa:{msg.get('id')}",
                    author=msg.get("from"),
                    is_direct=True,
                )
                res = pipeline.ingest(raw)
                results.append(res)
                if res.status == "added" and res.item_id and msg.get("from"):
                    save_contact(res.item_id, "whatsapp", str(msg["from"]))
                ack = settings.direct_auto_ack if send_ack is None else send_ack
                if ack and res.status == "added" and settings.whatsapp_access_token and settings.whatsapp_phone_id:
                    try:
                        requests.post(
                            f"https://graph.facebook.com/v26.0/{settings.whatsapp_phone_id}/messages",
                            headers={"Authorization": f"Bearer {settings.whatsapp_access_token}"},
                            json={"messaging_product": "whatsapp", "to": msg.get("from"), "type": "text",
                                  "text": {"body": ACK_TEXT}},
                            timeout=20,
                        )
                    except Exception as exc:
                        log.warning("Не удалось отправить ответ в WhatsApp: %s", exc)
    return results


# ---------- Ответ студенту: только после подтверждения оператором ----------

def save_contact(item_id: str, channel: str, address: str) -> None:
    """Куда ответить. Хранится отдельно от текста, удаляется вместе с обращением."""
    with db.tx() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO direct_contacts(item_id, channel, address, created_at) VALUES (?,?,?,?)",
            (item_id, channel, address, datetime.now(timezone.utc).isoformat(timespec="seconds")),
        )


# ---------- Instagram Direct (Instagram Messaging API, вебхук Meta) ----------

IG_SOURCE_ID = "direct_instagram"


def _ig_token() -> str:
    import os
    return os.environ.get("INSTAGRAM_ACCESS_TOKEN", "").strip()


def ensure_instagram_source() -> None:
    with db.tx() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO sources(id, type, name, url, config, enabled) VALUES (?,?,?,?,?,?)",
            (IG_SOURCE_ID, "direct", "Direct · Instagram университета", None, "{}", 1 if _ig_token() else 0),
        )
        if _ig_token():
            conn.execute("UPDATE sources SET enabled = 1 WHERE id = ?", (IG_SOURCE_ID,))


def handle_instagram(payload: dict[str, Any]) -> list[pipeline.IngestResult]:
    """Сообщения, которые студенты пишут в Instagram-аккаунт университета. Свои ответы (echo) пропускаются."""
    results = []
    for entry in payload.get("entry", []):
        for ev in entry.get("messaging", []) or []:
            msg = ev.get("message") or {}
            if not msg.get("text") or msg.get("is_echo"):
                continue
            ts = int(ev.get("timestamp", 0)) / 1000
            raw = pipeline.RawItem(
                source_id=IG_SOURCE_ID,
                source_type="direct",
                source_name="Direct (приватное обращение)",
                text=msg["text"],
                published_at=datetime.fromtimestamp(ts, tz=timezone.utc).isoformat(),
                external_id=f"ig:{msg.get('mid')}",
                author=str(ev.get("sender", {}).get("id")),
                is_direct=True,
            )
            res = pipeline.ingest(raw)
            results.append(res)
            if res.status == "added" and res.item_id and ev.get("sender", {}).get("id"):
                save_contact(res.item_id, "instagram", str(ev["sender"]["id"]))
    return results


def verify_meta_signature(body: bytes, header: str | None) -> bool:
    import hashlib
    import hmac
    import os

    secret = (os.environ.get("INSTAGRAM_APP_SECRET") or os.environ.get("WHATSAPP_APP_SECRET") or "").strip()
    if not secret:
        return True
    expected = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header or "")


def reply_channel(item: dict[str, Any]) -> str | None:
    """Можно ли ответить и через что. None — канал не подключён или адресат неизвестен."""
    row = db.query_one("SELECT channel FROM direct_contacts WHERE item_id = ?", (item["id"],))
    channel = row["channel"] if row else ("telegram" if item.get("source_id") == SOURCE_ID else None)
    if channel == "telegram" and settings.telegram_bot_token:
        return channel
    if channel == "whatsapp" and settings.whatsapp_access_token and settings.whatsapp_phone_id:
        return channel
    if channel == "instagram" and _ig_token():
        return channel
    return None


TEMPLATES = {
    "Новое": "Здравствуйте! Ваше обращение получено. Мы передадим его в профильную службу университета.",
    "Передано": "Здравствуйте! Ваше обращение передано в службу «{department}». Мы сообщим о результате.",
    "В работе": "Здравствуйте! Служба «{department}» уже занимается вашим вопросом.",
    "Решено": "Здравствуйте! По вашему обращению приняты меры. Спасибо, что сообщили.",
    "Закрыто": "Здравствуйте! Работа по вашему обращению завершена. Спасибо, что сообщили.",
}


def draft_reply(item: dict[str, Any]) -> dict[str, Any]:
    """Черновик ответа. С ключом Gemini — по смыслу обращения, иначе шаблон по статусу."""
    base = TEMPLATES.get(item.get("status") or "Новое", TEMPLATES["Новое"]).format(department=item.get("department"))
    text, by = base, "template"
    if settings.llm_enabled:
        try:
            from .classifier import call_gemini
            system = ("Ты помогаешь сотруднику Торайгыров университета ответить студенту. Напиши вежливый ответ "
                      "на русском, 2–3 предложения, без обещаний конкретных сроков, которых нет в данных. "
                      "Верни только текст ответа.")
            prompt = (f"Обращение (персональные данные скрыты): {item['text_masked']}\n"
                      f"Служба: {item.get('department')}. Статус: {item.get('status')}.")
            out = call_gemini(prompt, system)
            if isinstance(out, str) and out.strip():
                text, by = out.strip().strip('"'), "gemini"
        except Exception as exc:
            log.info("Черновик ответа по шаблону: %s", exc)
    return {"text": text, "by": by, "channel": reply_channel(item)}


def send_reply(item: dict[str, Any], text: str, username: str) -> dict[str, Any]:
    channel = reply_channel(item)
    row = db.query_one("SELECT address FROM direct_contacts WHERE item_id = ?", (item["id"],))
    address = row["address"] if row else (str(item.get("external_id") or "").split(":")[0] or None)
    status, error = "sent", None
    if not channel or not address:
        status, error = "failed", "Канал ответа не подключён или адресат неизвестен"
    else:
        try:
            if channel == "telegram":
                _api("sendMessage", chat_id=int(address), text=text)
            elif channel == "instagram":
                import os
                r = requests.post(
                    f"https://graph.instagram.com/v26.0/{os.environ.get('INSTAGRAM_USER_ID', 'me')}/messages",
                    headers={"Authorization": f"Bearer {_ig_token()}"},
                    json={"recipient": {"id": address}, "message": {"text": text}},
                    timeout=20,
                )
                r.raise_for_status()
            else:
                r = requests.post(
                    f"https://graph.facebook.com/v26.0/{settings.whatsapp_phone_id}/messages",
                    headers={"Authorization": f"Bearer {settings.whatsapp_access_token}"},
                    json={"messaging_product": "whatsapp", "to": address, "type": "text", "text": {"body": text}},
                    timeout=20,
                )
                r.raise_for_status()
        except Exception as exc:
            status, error = "failed", str(exc)[:300]
    with db.tx() as conn:
        conn.execute(
            "INSERT INTO replies(item_id, username, text, channel, status, error, at) VALUES (?,?,?,?,?,?,?)",
            (item["id"], username, text, channel, status, error, datetime.now(timezone.utc).isoformat(timespec="seconds")),
        )
    db.audit(username, "direct_reply", {"item_id": item["id"], "status": status})
    return {"status": status, "error": error, "channel": channel}
