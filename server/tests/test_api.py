import io

import pytest
from openpyxl import load_workbook
from starlette.testclient import TestClient

from app import db, seed
from app.api import create_app


@pytest.fixture()
def client():
    app = create_app(start_background=False)
    seed.seed()
    return TestClient(app)


def login(client, username):
    r = client.post("/api/auth/login", json={"username": username, "password": username})
    assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["token"]}


def test_requires_auth_and_rejects_bad_password(client):
    assert client.get("/api/items").status_code == 401
    assert client.post("/api/auth/login", json={"username": "admin", "password": "x"}).status_code == 401
    assert client.get("/api/items", headers={"Authorization": "Bearer forged.token"}).status_code == 401


def test_overview_has_dashboard_blocks(client):
    data = client.get("/api/overview?days=14", headers=login(client, "analyst")).json()
    s = data["stats"]
    assert s["total"] > 100 and -100 <= s["mood"] <= 100
    for key in ("high_share", "resolved_share", "review_share", "avg_transfer_hours", "prev_total"):
        assert key in s
    assert len(data["by_day"]) >= 14 and data["by_source"] and data["top_clusters"]
    dep = next(d for d in data["departments"] if d["name"] == "Общежития")
    assert dep["total"] > 0 and dep["rating"] is not None


def test_filters_and_drilldown_match_counts(client):
    h = login(client, "analyst")
    ov = client.get("/api/overview?days=14", headers=h).json()["stats"]
    done = client.get("/api/items?days=14&status=done&page_size=1", headers=h).json()["total"]
    review = client.get("/api/items?days=14&review=1&page_size=1", headers=h).json()["total"]
    assert done == ov["resolved"] and review == ov["review"]
    zhkh = client.get("/api/items?days=14&department=Общежития&page_size=200", headers=h).json()
    assert zhkh["items"] and all(i["department"] == "Общежития" for i in zhkh["items"])


def test_department_role_sees_only_own_sphere(client):
    items = client.get("/api/items?page_size=200&days=0", headers=login(client, "dorm")).json()["items"]
    assert items and {i["department"] for i in items} == {"Общежития"}


def test_direct_text_hidden_for_viewer_and_masked_for_analyst(client):
    viewer = client.get("/api/items?direct=only&days=0", headers=login(client, "viewer")).json()["items"]
    assert viewer and all(i["text"].startswith("Приватное обращение") for i in viewer)
    analyst = client.get("/api/items?direct=only&days=0", headers=login(client, "analyst")).json()["items"]
    assert all("ИИН" not in i["text"] or "[ИИН]" in i["text"] for i in analyst)
    assert not any("900101400123" in i["text"] for i in analyst)
    item_id = analyst[0]["id"]
    client.get(f"/api/items/{item_id}", headers=login(client, "analyst"))
    assert db.query_one("SELECT * FROM audit_log WHERE action = 'direct_view'")


def test_edit_records_history_and_viewer_cannot_edit(client):
    h = login(client, "analyst")
    item = client.get("/api/items?page_size=1&days=0", headers=h).json()["items"][0]
    r = client.patch(f"/api/items/{item['id']}", json={"status": "В работе", "department": "Питание"}, headers=h)
    assert r.status_code == 200 and r.json()["status"] == "В работе" and r.json()["confidence"] == 1.0
    detail = client.get(f"/api/items/{item['id']}", headers=h).json()
    assert {x["field"] for x in detail["history"]} >= {"status", "department"}
    assert detail["cluster"] is not None
    assert client.patch(f"/api/items/{item['id']}", json={"status": "Решено"},
                        headers=login(client, "viewer")).status_code == 403
    assert client.patch(f"/api/items/{item['id']}", json={"status": "Непонятно"}, headers=h).status_code == 400


def test_assign_cluster_moves_all_items(client):
    h = login(client, "analyst")
    cluster = client.get("/api/clusters?days=14", headers=h).json()["clusters"][0]
    r = client.post(f"/api/clusters/{cluster['id']}/assign", json={"department": cluster["department"]}, headers=h)
    assert r.status_code == 200 and r.json()["updated"] >= 1
    items = client.get(f"/api/items?cluster_id={cluster['id']}&days=0&page_size=200", headers=h).json()["items"]
    assert all(i["status"] != "Новое" for i in items)


def test_export_xlsx_and_csv_roundtrip_import(client):
    h = login(client, "admin")
    x = client.get("/api/export.xlsx?days=14", headers=h)
    assert x.status_code == 200
    ws = load_workbook(io.BytesIO(x.content)).active
    assert ws["A1"].value == "ID" and ws.max_row > 10
    csv_bytes = client.get("/api/export.csv?days=14&department=Общежития", headers=h).content
    assert csv_bytes.startswith("﻿".encode())
    r = client.post("/api/import", files={"file": ("export.csv", csv_bytes, "text/csv")}, headers=h)
    assert r.status_code == 200 and r.json()["added"] == 0  # всё уже есть — копий нет


def test_import_new_rows_get_classified(client):
    h = login(client, "analyst")
    csv_text = ("text,source,date\n"
                "\"В общежитии № 2 на кухне не работает плита\",Instagram,2026-10-28T10:00:00+05:00\n")
    r = client.post("/api/import", files={"file": ("new.csv", csv_text.encode(), "text/csv")}, headers=h)
    assert r.json()["added"] == 1
    item = client.get("/api/items?q=плита&days=0", headers=h).json()["items"][0]
    assert item["department"] == "Общежития" and item["classified_by"] == "rules"
    bad = client.post("/api/import", files={"file": ("bad.csv", b"text,date\nx,2026-10-28", "text/csv")}, headers=h)
    assert bad.status_code == 400


def test_ask_returns_answer_with_evidence(client):
    r = client.post("/api/ask", json={"question": "Какие главные жалобы по общежитиям за неделю?"},
                    headers=login(client, "analyst")).json()
    assert r["found"] > 0 and r["items"] and all(i["department"] == "Общежития" for i in r["items"])
    assert r["filters"]["department"] == "Общежития" and r["filters"]["days"] == 7


def test_classify_preview_and_digest(client):
    h = login(client, "analyst")
    r = client.post("/api/classify", json={"text": "Срочно! В общежитии прорвало трубу, нет воды, мёрзнем"}, headers=h).json()
    assert r["department"] == "Общежития" and r["urgency_markers"]
    d = client.get("/api/digest?period=week", headers=h).json()
    assert d["departments"] and d["summary"]


def test_admin_only_endpoints(client):
    assert client.get("/api/audit", headers=login(client, "analyst")).status_code == 403
    assert client.get("/api/audit", headers=login(client, "admin")).status_code == 200
    src = client.get("/api/sources", headers=login(client, "viewer")).json()
    assert {s["id"] for s in src["sources"]} >= {"tg_tou_edu", "google_news", "instagram"}


def test_delete_on_request(client):
    h = login(client, "admin")
    item = client.get("/api/items?page_size=1&days=0", headers=h).json()["items"][0]
    assert client.delete(f"/api/items/{item['id']}", headers=h).status_code == 200
    assert client.get(f"/api/items/{item['id']}", headers=h).status_code == 404


def test_telegram_webhook_requires_secret(client, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "telegram_webhook_secret", "s3cret")
    upd = {"update_id": 1, "message": {"message_id": 5, "date": 1761700000, "text": "Нет света в подъезде, ИИН 900101400123",
                                       "chat": {"id": 42, "type": "private"}, "from": {"id": 42}}}
    assert client.post("/api/direct/telegram", json=upd).status_code == 403
    ok = client.post("/api/direct/telegram", json=upd, headers={"X-Telegram-Bot-Api-Secret-Token": "s3cret"})
    assert ok.status_code == 200
    row = db.query_one("SELECT * FROM items WHERE external_id = '42:5'")
    assert row["is_direct"] == 1 and "900101400123" not in row["text_masked"]


def test_admin_adds_sources_and_sees_requirements(client):
    h = login(client, "admin")
    r = client.post("/api/sources", json={"type": "telegram", "value": "https://t.me/pavlodaronline_test"}, headers=h)
    assert r.status_code == 201 and r.json()["url"] == "https://t.me/s/pavlodaronline_test"
    assert client.post("/api/sources", json={"type": "rss", "value": "ftp://x"}, headers=h).status_code == 400
    assert client.post("/api/sources", json={"type": "news_query", "value": "Экибастуз"}, headers=h).status_code == 201
    assert client.post("/api/sources", json={"type": "telegram", "value": "abc_def"},
                       headers=login(client, "analyst")).status_code == 403
    src = {s["id"]: s for s in client.get("/api/sources", headers=h).json()["sources"]}
    assert src["instagram"]["requires"] and src["instagram"]["configured"] is False
    assert "google_news" in src
    r = client.patch("/api/sources/instagram", json={"config": {"usernames": ["akimat_pvl"]}}, headers=h)
    assert r.status_code == 200 and "akimat_pvl" in r.json()["config"]


def test_whatsapp_webhook_verify_and_receive(client, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "whatsapp_verify_token", "vt")
    ok = client.get("/api/direct/whatsapp?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42")
    assert ok.status_code == 200 and ok.text == "42"
    assert client.get("/api/direct/whatsapp?hub.mode=subscribe&hub.verify_token=no&hub.challenge=1").status_code == 403
    payload = {"entry": [{"changes": [{"value": {"messages": [
        {"from": "77011234567", "id": "wamid.1", "timestamp": "1761700000", "type": "text",
         "text": {"body": "Во дворе на Кутузова 5 не вывозят мусор, мой номер 87011234567"}}]}}]}]}
    assert client.post("/api/direct/whatsapp", json=payload).status_code == 200
    row = db.query_one("SELECT * FROM items WHERE external_id = 'wa:wamid.1'")
    assert row["is_direct"] == 1 and "87011234567" not in row["text_masked"]


def test_overview_todo_counts_match_drilldown(client):
    h = login(client, "analyst")
    todo = client.get("/api/overview?days=14", headers=h).json()["todo"]
    urgent = client.get("/api/items?days=0&priority=high&status=Новое&page_size=1", headers=h).json()["total"]
    stale = client.get("/api/items?days=0&stale=1&page_size=1", headers=h).json()["total"]
    review = client.get("/api/items?days=0&review=1&status=open&page_size=1", headers=h).json()["total"]
    assert todo["urgent_new"] == urgent and todo["stale"] == stale and todo["review"] == review
    assert stale > 0
