"""REST API (ТЗ 6.1, слой 4). Starlette — основа FastAPI; без лишних зависимостей."""

from __future__ import annotations

import json
import os
import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable

from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from . import analytics, assistant, auth, collector, db, direct, importer, operations, pipeline, portal
from .classifier import classify, model_chain
from .config import settings
from .taxonomy import DEPARTMENT_NAMES, DEPARTMENTS, PRIORITIES, SENTIMENTS, STATUSES

log = logging.getLogger("unitou.api")
Handler = Callable[..., Awaitable[Response]]


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        self.status, self.message = status, message


def _json(data: Any, status: int = 200) -> JSONResponse:
    return JSONResponse(data, status_code=status)


def current_user(request: Request) -> auth.User:
    header = request.headers.get("authorization", "")
    token = header[7:] if header.lower().startswith("bearer ") else request.query_params.get("token")
    user = auth.user_from_token(token)
    if not user:
        raise ApiError(401, "Нужен вход в систему.")
    return user


def need(user: auth.User, *, edit: bool = False, admin: bool = False) -> None:
    if admin and not user.is_admin:
        raise ApiError(403, "Доступно только администратору.")
    if edit and not user.can_edit:
        raise ApiError(403, "Недостаточно прав для изменения.")


async def _body(request: Request) -> dict[str, Any]:
    try:
        data = await request.json()
    except (json.JSONDecodeError, ValueError):
        raise ApiError(400, "Тело запроса — JSON.")
    if not isinstance(data, dict):
        raise ApiError(400, "Тело запроса — JSON-объект.")
    return data


def _get_item(item_id: str, user: auth.User) -> dict[str, Any]:
    scope, params = auth.scope_sql(user)
    item = db.query_one(f"SELECT * FROM items WHERE id = ? AND {scope}", [item_id, *params])
    if not item:
        raise ApiError(404, "Обращение не найдено.")
    return item


# ---------- auth ----------

async def login(request: Request) -> Response:
    data = await _body(request)
    user = auth.authenticate(str(data.get("username", "")), str(data.get("password", "")))
    if not user:
        db.audit(str(data.get("username", ""))[:40], "login_failed")
        raise ApiError(401, "Неверный логин или пароль.")
    db.audit(user.username, "login")
    return _json({"token": auth.issue_token(user), "user": user.to_dict()})


async def me(request: Request) -> Response:
    return _json(current_user(request).to_dict())


# ---------- справочники и состояние ----------

def _demo_logins() -> list[dict[str, str]]:
    out = []
    for raw in settings.bootstrap_users.split(";"):
        parts = [p.strip() for p in raw.split(":")]
        if len(parts) >= 3 and parts[0] and parts[0] == parts[1]:
            out.append({"login": parts[0], "password": parts[1], "role": parts[2]})
    return out


async def health(request: Request) -> Response:
    return _json({
        "ok": True,
        "llm": settings.llm_enabled,
        "model": settings.gemini_model if settings.llm_enabled else None,
        "models_available": model_chain() if settings.llm_enabled else [],
        "collect_enabled": settings.collect_enabled,
        "direct_bot": bool(settings.telegram_bot_token),
        "items": (db.query_one("SELECT count(*) AS n FROM items") or {}).get("n", 0),
        # Экран входа подсказывает только учётные записи с паролем по умолчанию (пароль = логин).
        # Как только пароль сменён в BOOTSTRAP_USERS, подсказка для этой записи пропадает.
        "demo_logins": _demo_logins(),
    })


async def meta(request: Request) -> Response:
    current_user(request)
    return _json({
        "departments": [{"name": n, "topics": DEPARTMENTS[n]["topics"]} for n in DEPARTMENT_NAMES],
        "statuses": list(STATUSES),
        "sentiments": list(SENTIMENTS),
        "priorities": list(PRIORITIES),
        "sources": [{"id": s["id"], "name": s["name"], "type": s["type"]} for s in db.query(
            "SELECT id, name, type FROM sources ORDER BY name")] + [
            {"id": r["source_name"], "name": r["source_name"], "type": r["source_type"]}
            for r in db.query("SELECT DISTINCT source_name, source_type FROM items WHERE source_id NOT IN "
                              "(SELECT id FROM sources)")],
        "review_threshold": settings.review_threshold,
        "llm": settings.llm_enabled,
    })


# ---------- обращения ----------

async def list_items(request: Request) -> Response:
    user = current_user(request)
    f = analytics.Filters.from_query(request.query_params)
    page = max(0, int(request.query_params.get("page", 0) or 0))
    size = min(200, max(1, int(request.query_params.get("page_size", 25) or 25)))
    sort = request.query_params.get("sort", "date")
    order = {
        "date": "published_at DESC",
        "priority": "priority_score DESC, published_at DESC",
        "confidence": "confidence ASC, published_at DESC",
    }.get(sort, "published_at DESC")
    sql, params = analytics.where(f, user)
    total = db.query_one(f"SELECT count(*) AS n FROM items WHERE {sql}", params)["n"]
    rows = db.query(
        f"SELECT * FROM items WHERE {sql} ORDER BY {order} LIMIT ? OFFSET ?",
        [*params, size, page * size],
    )
    ids = sorted({r["cluster_id"] for r in rows if r["cluster_id"]})
    titles = {}
    if ids:
        marks = ",".join("?" for _ in ids)
        titles = {c["id"]: c["title"] for c in db.query(f"SELECT id, title FROM clusters WHERE id IN ({marks})", ids)}
    items = []
    for r in rows:
        p = {**auth.present_item(r, user), **operations.sla_info(r)}
        p["cluster_title"] = titles.get(r["cluster_id"])
        items.append(p)
    return _json({"total": total, "page": page, "page_size": size, "items": items})


async def get_item(request: Request) -> Response:
    user = current_user(request)
    item = _get_item(request.path_params["item_id"], user)
    if item["is_direct"]:
        db.audit(user.username, "direct_view", {"item_id": item["id"]})  # журнал доступа к Direct
    cluster = db.query_one("SELECT id, title, priority, status FROM clusters WHERE id = ?", (item["cluster_id"],)) \
        if item["cluster_id"] else None
    history = db.query("SELECT username, field, old_value, new_value, at FROM item_history "
                       "WHERE item_id = ? ORDER BY id DESC", (item["id"],))
    extra: dict[str, Any] = {}
    if item["is_direct"] and user.can_read_direct:
        extra["replies"] = db.query("SELECT username, text, channel, status, error, at FROM replies "
                                    "WHERE item_id = ? ORDER BY id DESC", (item["id"],))
        extra["reply_channel"] = direct.reply_channel(item)
    return _json({**auth.present_item(item, user), **operations.sla_info(item), **extra,
                  "cluster": cluster, "history": history})


def _direct_for_reply(request: Request) -> tuple[auth.User, dict[str, Any]]:
    user = current_user(request)
    need(user, edit=True)
    item = _get_item(request.path_params["item_id"], user)
    if not item["is_direct"]:
        raise ApiError(400, "Ответить можно только на личное обращение (Direct).")
    return user, item


async def reply_draft(request: Request) -> Response:
    user, item = _direct_for_reply(request)
    return _json(direct.draft_reply(item))


async def reply_send(request: Request) -> Response:
    """Отправка студенту. Вызывается только кнопкой оператора — автоматически ответы не уходят (ТЗ 3.7.5)."""
    user, item = _direct_for_reply(request)
    body = await _body(request)
    text = str(body.get("text") or "").strip()
    if not text or len(text) > 2000:
        raise ApiError(400, "Напишите ответ (до 2000 символов).")
    if body.get("confirm") is not True:
        raise ApiError(400, "Нужно подтверждение оператора.")
    result = direct.send_reply(item, text, user.username)
    return _json(result, 200 if result["status"] == "sent" else 502)


async def ops_dashboard(request: Request) -> Response:
    user = current_user(request)
    return _json(operations.operations(analytics.Filters.from_query(request.query_params), user))


async def places_dashboard(request: Request) -> Response:
    user = current_user(request)
    return _json(operations.places(analytics.Filters.from_query(request.query_params), user))


async def ai_settings_view(request: Request) -> Response:
    """GET — состояние; PUT {key} — добавить ключ; DELETE ?hint=…abcd — убрать ключ с сайта;
    POST {action: check | test | relabel} — проверить ключи, проверить ИИ на примере, переразметить."""
    from . import ai_settings
    user = current_user(request)
    need(user, admin=True)
    if request.method == "GET":
        return _json(ai_settings.status())
    try:
        if request.method == "POST":
            body = await _body(request) if (await request.body()).strip() else {}
            action = str(body.get("action") or "check")
            if action == "test":
                return _json(ai_settings.test_key())
            if action == "relabel":
                started = ai_settings.start_relabel()
                return _json({**ai_settings.status(), "relabel_started": started})
            return _json(ai_settings.check_all())
        if request.method == "DELETE":
            result = ai_settings.remove_key(request.query_params.get("hint") or None)
        else:
            body = await _body(request)
            result = ai_settings.save_key(str(body.get("key") or ""))
            result["relabel_started"] = ai_settings.start_relabel()
            result["relabel"] = ai_settings.status()["relabel"]
    except ai_settings.KeyError_ as exc:
        raise ApiError(400, str(exc))
    db.audit(user.username, "ai_key_" + ("removed" if request.method == "DELETE" else "saved"), {"hint": result.get("hint")})
    return _json(result)


async def sentiment_view(request: Request) -> Response:
    user = current_user(request)
    return _json(operations.sentiment_dashboard(analytics.Filters.from_query(request.query_params), user))


async def report_docx(request: Request) -> Response:
    """Отчёт по подразделениям в Word (ТЗ 3.5.6, 3.8.5)."""
    from . import reports
    user = current_user(request)
    days = 1 if request.query_params.get("period") == "day" else 7
    data = reports.build_docx(user, days)
    name = "unitou-otchet-den.docx" if days == 1 else "unitou-otchet-nedelya.docx"
    return Response(data, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


async def alerts_view(request: Request) -> Response:
    return _json(operations.alerts(current_user(request)))


async def alerts_test(request: Request) -> Response:
    """Админ проверяет, что бот пишет в чат руководства."""
    user = current_user(request)
    need(user, admin=True)
    from . import notify
    ok = notify.send_telegram("✅ UniTOU: оповещения подключены. Сюда будут приходить всплески жалоб, "
                              "срочные обращения и отчёт по понедельникам.")
    if not ok:
        raise ApiError(400, "Не отправлено: проверьте TELEGRAM_BOT_TOKEN и ALERT_CHAT_ID, бот должен быть в чате.")
    return _json({"sent": True})


EDITABLE = {"department": DEPARTMENT_NAMES, "sentiment": SENTIMENTS, "priority": PRIORITIES,
            "status": STATUSES, "appeal_type": None}


def apply_changes(item: dict[str, Any], changes: dict[str, Any], user: auth.User) -> dict[str, Any]:
    updates: dict[str, Any] = {}
    for field, value in changes.items():
        if field not in EDITABLE:
            raise ApiError(400, f"Поле {field} нельзя менять.")
        allowed = EDITABLE[field]
        if allowed is not None and value not in allowed:
            raise ApiError(400, f"Недопустимое значение для {field}.")
        if user.role == "department" and field == "department" and value != user.department:
            # Сотрудник может вернуть обращение «не нам» — в «Прочее», для перераспределения.
            if value != "Прочее":
                raise ApiError(403, "Сотрудник подразделения может передать обращение только в «Прочее».")
        if item[field] != value:
            updates[field] = value
    if not updates:
        return item
    now = db.now_iso()
    if "status" in updates:
        if updates["status"] != "Новое" and not item["transferred_at"]:
            updates["transferred_at"] = now
        if updates["status"] in ("Решено", "Закрыто") and not item["resolved_at"]:
            updates["resolved_at"] = now
        if updates["status"] not in ("Решено", "Закрыто"):
            updates["resolved_at"] = None
    if "priority" in updates:
        updates["priority_manual"] = 1
    if "department" in updates or "sentiment" in updates:
        updates["confidence"] = 1.0  # проверено человеком
        updates["classified_by"] = f"operator:{user.username}"
    updates["updated_at"] = now
    with db.tx() as conn:
        sets = ", ".join(f"{k} = ?" for k in updates)
        conn.execute(f"UPDATE items SET {sets} WHERE id = ?", [*updates.values(), item["id"]])
        for field in changes:
            if field in updates:
                conn.execute(
                    "INSERT INTO item_history(item_id, username, field, old_value, new_value, at) "
                    "VALUES (?,?,?,?,?,?)",
                    (item["id"], user.username, field, str(item[field]), str(updates[field]), now),
                )
    old_cluster = item["cluster_id"]
    if "department" in updates:
        pipeline.assign_cluster(item["id"])  # перегруппировка после смены подразделения
    if old_cluster:
        pipeline.recompute_cluster(old_cluster)
    return db.query_one("SELECT * FROM items WHERE id = ?", (item["id"],)) or item


async def patch_item(request: Request) -> Response:
    user = current_user(request)
    need(user, edit=True)
    item = _get_item(request.path_params["item_id"], user)
    updated = apply_changes(item, await _body(request), user)
    db.audit(user.username, "item_update", {"item_id": item["id"]})
    return _json(auth.present_item(updated, user))


async def delete_item(request: Request) -> Response:
    """Удаление записи по запросу (ТЗ 5.6)."""
    user = current_user(request)
    need(user, admin=True)
    item = _get_item(request.path_params["item_id"], user)
    with db.tx() as conn:
        conn.execute("DELETE FROM item_history WHERE item_id = ?", (item["id"],))
        conn.execute("DELETE FROM items WHERE id = ?", (item["id"],))
    if item["cluster_id"]:
        pipeline.recompute_cluster(item["cluster_id"])
    db.audit(user.username, "item_delete", {"item_id": item["id"]})
    return _json({"deleted": item["id"]})


# ---------- аналитика ----------

async def overview(request: Request) -> Response:
    user = current_user(request)
    return _json(analytics.overview(analytics.Filters.from_query(request.query_params), user))


async def list_clusters(request: Request) -> Response:
    user = current_user(request)
    f = analytics.Filters.from_query(request.query_params)
    return _json({"clusters": analytics.clusters(f, user), "hot": analytics.hot_topics(f, user)})


async def assign_cluster(request: Request) -> Response:
    """Передать проблему целиком в подразделение (ТЗ 3.5.3)."""
    user = current_user(request)
    need(user, edit=True)
    cid = request.path_params["cluster_id"]
    data = await _body(request)
    department = data.get("department")
    status = data.get("status", "Передано")
    if department not in DEPARTMENT_NAMES or status not in STATUSES:
        raise ApiError(400, "Укажите подразделение и статус из справочника.")
    if user.role == "department" and department not in (user.department, "Прочее"):
        raise ApiError(403, "Можно передать только в своё подразделение или в «Прочее».")
    scope, params = auth.scope_sql(user)
    items = db.query(f"SELECT * FROM items WHERE cluster_id = ? AND {scope}", [cid, *params])
    if not items:
        raise ApiError(404, "Проблема не найдена.")
    for item in items:
        changes = {"department": department}
        if item["status"] not in ("Решено", "Закрыто") or status in ("Решено", "Закрыто"):
            changes["status"] = status
        apply_changes(item, changes, user)
    with db.tx() as conn:
        conn.execute("UPDATE clusters SET department = ? WHERE id = ?", (department, cid))
    pipeline.recompute_cluster(cid)
    db.audit(user.username, "cluster_assign", {"cluster_id": cid, "department": department})
    return _json({"updated": len(items), "cluster_id": cid})


async def ask(request: Request) -> Response:
    user = current_user(request)
    data = await _body(request)
    question = str(data.get("question", "")).strip()[:500]
    if not question:
        raise ApiError(400, "Задайте вопрос.")
    result = assistant.ask(question, user)
    rows = [db.query_one("SELECT * FROM items WHERE id = ?", (i,)) for i in result["item_ids"]]
    result["items"] = [auth.present_item(r, user) for r in rows if r]
    return _json(result)


async def digest(request: Request) -> Response:
    user = current_user(request)
    days = 7 if request.query_params.get("period") == "week" else 1
    return _json(assistant.digest(user, days=days, department=request.query_params.get("department")))


async def classify_preview(request: Request) -> Response:
    """Проверка классификации на произвольном тексте (для показа и отладки)."""
    current_user(request)
    data = await _body(request)
    text = str(data.get("text", "")).strip()[:4000]
    if not text:
        raise ApiError(400, "Нужен текст.")
    result = classify(text, examples=pipeline.correction_examples())
    from .priority import urgency_markers
    return _json({**result.to_dict(), "urgency_markers": urgency_markers(text),
                  "needs_review": result.confidence < settings.review_threshold})


async def submit_item(request: Request) -> Response:
    """Ручное добавление обращения оператором (например, со звонка)."""
    user = current_user(request)
    need(user, edit=True)
    data = await _body(request)
    raw = pipeline.RawItem(
        source_id="manual", source_type="manual", source_name=str(data.get("source") or "Ручной ввод"),
        text=str(data.get("text", ""))[:4000], published_at=str(data.get("date") or db.now_iso()),
        url=data.get("url") or None, location=data.get("location") or None,
    )
    res = pipeline.ingest(raw)
    if res.status != "added":
        raise ApiError(409 if res.status == "duplicate" else 400, res.reason or res.status)
    db.audit(user.username, "item_create", {"item_id": res.item_id})
    item = db.query_one("SELECT * FROM items WHERE id = ?", (res.item_id,))
    return _json(auth.present_item(item, user), 201)


# ---------- импорт / экспорт ----------

async def import_file(request: Request) -> Response:
    user = current_user(request)
    need(user, edit=True)
    form = await request.form()
    upload = form.get("file")
    if upload is None or not hasattr(upload, "read"):
        raise ApiError(400, "Прикрепите файл CSV или XLSX.")
    data = await upload.read()
    try:
        rows = importer.parse_file(upload.filename or "upload.csv", data)
        raws = importer.to_raw(rows, allow_direct=user.role in ("admin", "analyst"))
    except importer.ImportError_ as exc:
        raise ApiError(400, str(exc))
    counts = {"added": 0, "duplicate": 0, "spam": 0, "invalid": 0}
    for raw in raws:
        counts[pipeline.ingest(raw).status] += 1
    db.audit(user.username, "import", {"file": upload.filename, **counts})
    return _json(counts)


def _export_rows(request: Request, user: auth.User) -> list[dict[str, Any]]:
    f = analytics.Filters.from_query(request.query_params)
    rows = analytics.fetch_items(f, user)
    titles = {c["id"]: c["title"] for c in db.query("SELECT id, title FROM clusters")}
    out = []
    for r in rows:
        p = {**auth.present_item(r, user), **operations.sla_info(r)}
        p["cluster_title"] = titles.get(r["cluster_id"])
        out.append(p)
    return out


async def export_csv(request: Request) -> Response:
    user = current_user(request)
    rows = _export_rows(request, user)
    db.audit(user.username, "export_csv", {"rows": len(rows)})
    return Response(importer.export_csv(rows), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="unitou.csv"'})


async def export_xlsx(request: Request) -> Response:
    user = current_user(request)
    rows = _export_rows(request, user)
    summary = analytics.summarize([{**r, "is_direct": r["is_direct"]} for r in rows]) if rows else None
    db.audit(user.username, "export_xlsx", {"rows": len(rows)})
    return Response(
        importer.export_xlsx(rows, summary),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="unitou.xlsx"'},
    )


# ---------- источники и администрирование ----------

DIRECT_REQUIREMENTS: dict[str, tuple[str, tuple[str, ...]]] = {
    "direct_tg": ("TELEGRAM_BOT_TOKEN (бот от @BotFather)", ("TELEGRAM_BOT_TOKEN",)),
    "direct_whatsapp": ("WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID и WHATSAPP_VERIFY_TOKEN (WhatsApp Business Cloud API)",
                        ("WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID")),
    "direct_instagram": ("INSTAGRAM_ACCESS_TOKEN, INSTAGRAM_USER_ID и INSTAGRAM_VERIFY_TOKEN (Instagram Messaging API, вебхук /api/direct/instagram)",
                         ("INSTAGRAM_ACCESS_TOKEN", "INSTAGRAM_VERIFY_TOKEN")),
}


async def list_sources(request: Request) -> Response:
    current_user(request)
    sources = db.query("SELECT * FROM sources ORDER BY name")
    counts = {r["source_id"]: r["n"] for r in db.query("SELECT source_id, count(*) AS n FROM items GROUP BY source_id")}
    logs = db.query("SELECT * FROM collection_log ORDER BY id DESC LIMIT 30")
    import os as _os
    from .connectors import REQUIREMENTS, TOKEN_ENV
    for s in sources:
        s["config"] = json.loads(s["config"] or "{}")
        s["items"] = counts.get(s["id"], 0)
        s["requires"] = DIRECT_REQUIREMENTS.get(s["id"], (None, ()))[0] or REQUIREMENTS.get(s["type"])
        need = DIRECT_REQUIREMENTS.get(s["id"], (None, ()))[1] or TOKEN_ENV.get(s["type"], ())
        s["configured"] = all(_os.environ.get(n, "").strip() for n in need)
    other = db.query("SELECT source_name AS name, source_type AS type, count(*) AS items FROM items "
                     "WHERE source_id NOT IN (SELECT id FROM sources) GROUP BY source_name, source_type")
    total = (db.query_one("SELECT count(*) AS n FROM items WHERE is_relevant = 1") or {}).get("n", 0)
    direct_n = (db.query_one("SELECT count(*) AS n FROM items WHERE is_relevant = 1 AND is_direct = 1") or {}).get("n", 0)
    day_ago = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat(timespec="seconds")
    runs = db.query("SELECT * FROM collection_log WHERE started_at >= ?", (day_ago,))
    summary = {
        "total": total,
        "direct": direct_n,
        "direct_share": round(100 * direct_n / total, 1) if total else 0,
        "active": sum(1 for s in sources if s["enabled"] and (s["type"] == "direct" or s["configured"])),
        "runs_24h": len(runs),
        "added_24h": sum(r["added"] or 0 for r in runs),
        "errors_24h": sum(1 for r in runs if r["error"]),
        "spam_24h": sum(r["spam"] or 0 for r in runs),
        "interval_minutes": settings.collect_interval_minutes,
    }
    return _json({"sources": sources, "other": other, "log": logs, "collect_enabled": settings.collect_enabled,
                  "summary": summary})


async def run_source(request: Request) -> Response:
    user = current_user(request)
    need(user, edit=True)
    source_id = request.path_params["source_id"]
    if not db.query_one("SELECT id FROM sources WHERE id = ?", (source_id,)):
        raise ApiError(404, "Источник не найден.")
    result = collector.run_source(source_id)
    pipeline.recompute_all()
    db.audit(user.username, "collect", result)
    return _json(result)


async def run_all_sources(request: Request) -> Response:
    user = current_user(request)
    need(user, edit=True)
    started = collector.collect_in_background()
    db.audit(user.username, "collect_all", {"started": started})
    return _json({"started": started})


async def patch_source(request: Request) -> Response:
    user = current_user(request)
    need(user, admin=True)
    data = await _body(request)
    source_id = request.path_params["source_id"]
    if not db.query_one("SELECT id FROM sources WHERE id = ?", (source_id,)):
        raise ApiError(404, "Источник не найден.")
    with db.tx() as conn:
        if "enabled" in data:
            conn.execute("UPDATE sources SET enabled = ? WHERE id = ?", (1 if data["enabled"] else 0, source_id))
        if "config" in data:
            if not isinstance(data["config"], dict):
                raise ApiError(400, "config — объект.")
            conn.execute("UPDATE sources SET config = ? WHERE id = ?",
                         (json.dumps(data["config"], ensure_ascii=False), source_id))
        if data.get("name"):
            conn.execute("UPDATE sources SET name = ? WHERE id = ?", (str(data["name"])[:120], source_id))
    db.audit(user.username, "source_update", {"source_id": source_id, **data})
    return _json(db.query_one("SELECT * FROM sources WHERE id = ?", (source_id,)) or {})


async def reclassify(request: Request) -> Response:
    """Повторить ИИ-разметку записей, размеченных правилами (после сбоя или лимита Gemini)."""
    user = current_user(request)
    need(user, edit=True)
    done = pipeline.reclassify_pending(limit=int(request.query_params.get("limit", 15)))
    db.audit(user.username, "reclassify", {"done": done})
    return _json({"reclassified": done})


async def add_source(request: Request) -> Response:
    """Добавить источник: Telegram-канал, RSS-ленту или запрос Google Новостей (ТЗ 3.6)."""
    import re as _re
    import uuid as _uuid
    user = current_user(request)
    need(user, admin=True)
    data = await _body(request)
    kind = data.get("type")
    value = str(data.get("value", "")).strip()
    if not value:
        raise ApiError(400, "Укажите канал, адрес ленты или запрос.")
    if kind == "telegram":
        channel = value.rsplit("/", 1)[-1].lstrip("@")
        if not _re.fullmatch(r"[A-Za-z0-9_]{4,64}", channel):
            raise ApiError(400, "Имя канала: латиница, цифры и _, например pavlodaronline.")
        src = {"type": "telegram", "name": data.get("name") or f"Telegram · @{channel}",
               "url": f"https://t.me/s/{channel}", "config": {"channel": channel, "pages": 2}}
    elif kind == "rss":
        if not _re.match(r"^https?://", value):
            raise ApiError(400, "Адрес ленты должен начинаться с http:// или https://.")
        src = {"type": "rss", "name": data.get("name") or value.split("/")[2], "url": value,
               "config": {"feeds": [value], "max_items": 40}}
    elif kind == "news_query":
        src = {"type": "rss", "name": data.get("name") or f"Google Новости · {value}", "url": "https://news.google.com/",
               "config": {"queries": [value], "max_items": 40}}
    else:
        raise ApiError(400, "Тип: telegram, rss или news_query.")
    source_id = f"{src['type']}_{_uuid.uuid4().hex[:8]}"
    with db.tx() as conn:
        conn.execute(
            "INSERT INTO sources(id, type, name, url, config, schedule_minutes) VALUES (?,?,?,?,?,?)",
            (source_id, src["type"], src["name"], src["url"], json.dumps(src["config"], ensure_ascii=False),
             settings.collect_interval_minutes),
        )
    db.audit(user.username, "source_add", {"source_id": source_id, **src})
    return _json(db.query_one("SELECT * FROM sources WHERE id = ?", (source_id,)), 201)


async def whatsapp_webhook(request: Request) -> Response:
    if request.method == "GET":  # проверка вебхука Meta
        q = request.query_params
        if (q.get("hub.mode") == "subscribe" and settings.whatsapp_verify_token
                and q.get("hub.verify_token") == settings.whatsapp_verify_token):
            return Response(q.get("hub.challenge", ""), media_type="text/plain")
        raise ApiError(403, "Неверный токен проверки.")
    body = await request.body()
    if not direct.verify_whatsapp_signature(body, request.headers.get("x-hub-signature-256")):
        raise ApiError(403, "Неверная подпись.")
    try:
        payload = json.loads(body or b"{}")
    except json.JSONDecodeError:
        raise ApiError(400, "Тело запроса — JSON.")
    direct.handle_whatsapp(payload)
    return _json({"ok": True})


async def instagram_webhook(request: Request) -> Response:
    verify = (os.environ.get("INSTAGRAM_VERIFY_TOKEN") or settings.whatsapp_verify_token or "").strip()
    if request.method == "GET":
        q = request.query_params
        if q.get("hub.mode") == "subscribe" and verify and q.get("hub.verify_token") == verify:
            return Response(q.get("hub.challenge", ""), media_type="text/plain")
        raise ApiError(403, "Неверный токен проверки.")
    body = await request.body()
    if not direct.verify_meta_signature(body, request.headers.get("x-hub-signature-256")):
        raise ApiError(403, "Неверная подпись.")
    try:
        payload = json.loads(body or b"{}")
    except json.JSONDecodeError:
        raise ApiError(400, "Тело запроса — JSON.")
    direct.handle_instagram(payload)
    return _json({"ok": True})


async def taxonomy_view(request: Request) -> Response:
    current_user(request)
    from . import taxonomy
    extra = taxonomy.custom()
    return _json({"departments": [
        {"name": n, "topics": DEPARTMENTS[n]["topics"], "keywords": DEPARTMENTS[n]["keywords"],
         "custom_keywords": extra.get(n, {}).get("keywords", []), "custom_topics": extra.get(n, {}).get("topics", []),
         "responsible": extra.get(n, {}).get("responsible", "")}
        for n in DEPARTMENT_NAMES]})


async def taxonomy_update(request: Request) -> Response:
    user = current_user(request)
    need(user, admin=True)
    from . import taxonomy
    body = await _body(request)
    name = request.path_params["name"]
    try:
        saved = taxonomy.save_custom(name, keywords=list(body.get("keywords") or []),
                                     topics=list(body.get("topics") or []), responsible=body.get("responsible"))
    except KeyError:
        raise ApiError(404, "Нет такого подразделения.")
    db.audit(user.username, "taxonomy_update", {"department": name})
    return _json(saved)


async def audit_log(request: Request) -> Response:
    user = current_user(request)
    need(user, admin=True)
    return _json({"log": db.query("SELECT * FROM audit_log ORDER BY id DESC LIMIT 200")})


async def telegram_webhook(request: Request) -> Response:
    secret = request.headers.get("x-telegram-bot-api-secret-token", "")
    if not settings.telegram_webhook_secret or secret != settings.telegram_webhook_secret:
        raise ApiError(403, "Неверный секрет вебхука.")
    direct.handle_update(await _body(request))
    return _json({"ok": True})


# ---------- студенческий портал (открыт без входа) ----------

def _student(request: Request) -> str:
    return portal.voter_hash(request.headers.get("x-student-id"))


def _optional_user(request: Request) -> auth.User | None:
    try:
        return current_user(request)
    except ApiError:
        return None


def _portal_call(fn: Callable[[], Any], status: int = 200) -> Response:
    try:
        return _json(fn(), status)
    except portal.PortalError as exc:
        raise ApiError(exc.status, exc.message)


async def portal_posts(request: Request) -> Response:
    qp = request.query_params
    user = _optional_user(request)
    return _portal_call(lambda: {"posts": portal.list_posts(
        sort=qp.get("sort", "top"), kind=qp.get("kind", ""), status=qp.get("status", ""), q=qp.get("q", ""),
        department=qp.get("department", ""), me=_student(request),
        include_hidden=bool(user and user.can_edit and qp.get("hidden") == "1"))})


async def portal_create(request: Request) -> Response:
    data = await _body(request)
    user = _optional_user(request)
    role = "teacher" if user and user.role == "teacher" else "student"
    me = _student(request) or (portal.voter_hash(f"staff:{user.username}") if user else "")
    return _portal_call(lambda: portal.create_post(str(data.get("kind", "")), str(data.get("text", "")), me,
                                                   author_role=role), 201)


async def portal_vote(request: Request) -> Response:
    return _portal_call(lambda: portal.vote(request.path_params["post_id"], _student(request)))


async def portal_reply(request: Request) -> Response:
    user = current_user(request)
    data = await _body(request)
    if user.role == "teacher":
        # Преподаватель отвечает публично на учебные посты; статусы и модерация — у администрации.
        try:
            post = portal.get_post(request.path_params["post_id"])
        except portal.PortalError as exc:
            raise ApiError(exc.status, exc.message)
        if post.get("department") != (user.department or "Учебный процесс"):
            raise ApiError(403, "Преподаватель отвечает только на вопросы об учёбе.")
        if not data.get("reply"):
            raise ApiError(400, "Напишите ответ.")
        portal.reply(post["id"], str(data["reply"]), "Преподаватель")
        db.audit(user.username, "portal_reply", {"post_id": post["id"]})
        return _portal_call(lambda: portal.get_post(post["id"]))
    need(user, edit=True)
    try:
        post = portal.get_post(request.path_params["post_id"])
    except portal.PortalError as exc:
        raise ApiError(exc.status, exc.message)
    if user.role == "department" and post.get("department") != user.department:
        raise ApiError(403, "Можно отвечать только на посты своей службы.")
    if data.get("status") and post.get("item_id"):
        if data["status"] not in STATUSES:
            raise ApiError(400, "Недопустимый статус.")
        apply_changes(_get_item(post["item_id"], user), {"status": data["status"]}, user)
    if data.get("hidden") is not None:
        need(user, admin=True)
        portal.set_hidden(post["id"], bool(data["hidden"]))
    if data.get("reply"):
        # Публично подписываем службой, а не именем сотрудника.
        portal.reply(post["id"], str(data["reply"]), f"Служба «{post.get('department') or 'Прочее'}»")
    db.audit(user.username, "portal_reply", {"post_id": post["id"]})
    return _portal_call(lambda: portal.get_post(post["id"]))


async def portal_stats(request: Request) -> Response:
    dept = request.query_params.get("department", "")
    if dept and dept not in DEPARTMENT_NAMES:
        raise ApiError(400, "Неизвестная служба.")
    return _portal_call(lambda: portal.stats(int(request.query_params.get("days", 30) or 30), dept))


async def portal_ask(request: Request) -> Response:
    data = await _body(request)
    return _portal_call(lambda: portal.ask_bot(str(data.get("question", ""))))


# ---------- сборка приложения ----------

def _wrap(handler: Handler) -> Handler:
    async def inner(request: Request) -> Response:
        try:
            return await handler(request)
        except ApiError as exc:
            return _json({"error": exc.message}, exc.status)
        except Exception:
            log.exception("Ошибка обработки %s", request.url.path)
            return _json({"error": "Внутренняя ошибка сервера."}, 500)

    return inner


def routes() -> list[Any]:
    r = [
        ("/api/health", health, ["GET"]),
        ("/api/auth/login", login, ["POST"]),
        ("/api/me", me, ["GET"]),
        ("/api/meta", meta, ["GET"]),
        ("/api/items", list_items, ["GET"]),
        ("/api/items", submit_item, ["POST"]),
        ("/api/items/{item_id}", get_item, ["GET"]),
        ("/api/items/{item_id}", patch_item, ["PATCH"]),
        ("/api/items/{item_id}", delete_item, ["DELETE"]),
        ("/api/overview", overview, ["GET"]),
        ("/api/operations", ops_dashboard, ["GET"]),
        ("/api/places", places_dashboard, ["GET"]),
        ("/api/alerts", alerts_view, ["GET"]),
        ("/api/sentiment", sentiment_view, ["GET"]),
        ("/api/settings/ai", ai_settings_view, ["GET", "POST", "PUT", "DELETE"]),
        ("/api/report.docx", report_docx, ["GET"]),
        ("/api/alerts/test", alerts_test, ["POST"]),
        ("/api/items/{item_id}/reply-draft", reply_draft, ["GET"]),
        ("/api/items/{item_id}/reply", reply_send, ["POST"]),
        ("/api/clusters", list_clusters, ["GET"]),
        ("/api/clusters/{cluster_id}/assign", assign_cluster, ["POST"]),
        ("/api/ask", ask, ["POST"]),
        ("/api/digest", digest, ["GET"]),
        ("/api/classify", classify_preview, ["POST"]),
        ("/api/import", import_file, ["POST"]),
        ("/api/export.csv", export_csv, ["GET"]),
        ("/api/export.xlsx", export_xlsx, ["GET"]),
        ("/api/sources", list_sources, ["GET"]),
        ("/api/sources", add_source, ["POST"]),
        ("/api/sources/run", run_all_sources, ["POST"]),
        ("/api/sources/{source_id}/run", run_source, ["POST"]),
        ("/api/sources/{source_id}", patch_source, ["PATCH"]),
        ("/api/audit", audit_log, ["GET"]),
        ("/api/taxonomy", taxonomy_view, ["GET"]),
        ("/api/taxonomy/{name}", taxonomy_update, ["PUT"]),
        ("/api/reclassify", reclassify, ["POST"]),
        ("/api/portal/posts", portal_posts, ["GET"]),
        ("/api/portal/posts", portal_create, ["POST"]),
        ("/api/portal/posts/{post_id}/vote", portal_vote, ["POST"]),
        ("/api/portal/posts/{post_id}/reply", portal_reply, ["POST"]),
        ("/api/portal/stats", portal_stats, ["GET"]),
        ("/api/portal/ask", portal_ask, ["POST"]),
        ("/api/direct/telegram", telegram_webhook, ["POST"]),
        ("/api/direct/whatsapp", whatsapp_webhook, ["GET", "POST"]),
        ("/api/direct/instagram", instagram_webhook, ["GET", "POST"]),
    ]
    # Starlette сопоставляет путь+метод по первому совпадению пути, поэтому объединяем методы.
    grouped: dict[str, dict[str, Handler]] = {}
    for path, handler, methods in r:
        for m in methods:
            grouped.setdefault(path, {})[m] = handler
    out = []
    for path, handlers in grouped.items():
        async def dispatch(request: Request, _h: dict[str, Handler] = handlers) -> Response:
            handler = _h.get(request.method)
            if handler is None:
                return _json({"error": "Метод не поддерживается."}, 405)
            return await _wrap(handler)(request)
        out.append(Route(path, dispatch, methods=list(handlers)))
    return out


def create_app(start_background: bool = True) -> Starlette:
    db.get_conn()
    portal.ensure_schema()
    auth.ensure_users()
    collector.ensure_sources()
    direct.ensure_source()
    direct.ensure_whatsapp_source()
    direct.ensure_instagram_source()
    from . import ai_settings
    ai_settings.load_saved_key()
    if settings.seed_demo:
        from . import seed
        seed.seed()
    else:
        pipeline.recompute_all()
    pipeline.encrypt_existing_direct()
    if start_background:
        collector.start_scheduler()
        direct.start_polling()
        direct.purge_expired()
    app_routes = routes()
    static = Path(settings.static_dir)
    if static.exists():
        index = static / "index.html"
        root = static.resolve()

        async def spa(request: Request) -> Response:
            # Файлы сборки вне assets (планы этажей floors/*.svg, favicon.svg) отдаём как есть,
            # остальные адреса — страница приложения. Выйти за пределы папки сборки нельзя.
            rel = request.path_params.get("path") or ""
            if rel:
                target = (root / rel).resolve()
                if target.is_file() and target.is_relative_to(root):
                    return FileResponse(target)
            return FileResponse(index)

        app_routes += [
            Mount("/assets", StaticFiles(directory=static / "assets"), name="assets")
            if (static / "assets").exists() else Route("/assets/{p:path}", spa),
            Route("/{path:path}", spa),
        ]
    middleware = [Middleware(CORSMiddleware, allow_origins=settings.cors_origins,
                             allow_methods=["*"], allow_headers=["*"])]
    return Starlette(routes=app_routes, middleware=middleware)
