from datetime import datetime, timedelta, timezone

import pytest
from starlette.testclient import TestClient

from app import db, direct, notify, operations, seed
from app.api import create_app
from app.auth import User
from app.config import settings

ADMIN = User(username="admin", role="admin")


@pytest.fixture()
def client():
    app = create_app(start_background=False)
    seed.seed()
    return TestClient(app)


def login(client, username):
    r = client.post("/api/auth/login", json={"username": username, "password": username})
    return {"Authorization": "Bearer " + r.json()["token"]}


def test_sla_info_by_priority():
    now = datetime(2026, 10, 30, 12, tzinfo=timezone.utc)
    item = {"priority": "high", "status": "Новое", "published_at": (now - timedelta(hours=30)).isoformat()}
    info = operations.sla_info(item, now)
    assert info["overdue"] and info["hours_left"] == -6.0 and info["sla_hours"] == 24
    soon = operations.sla_info({**item, "published_at": (now - timedelta(hours=20)).isoformat()}, now)
    assert soon["due_soon"] and not soon["overdue"]
    done = operations.sla_info({**item, "status": "Решено", "resolved_at": (now - timedelta(hours=10)).isoformat()}, now)
    assert not done["overdue"] and done["met_sla"] is True  # решено за 20 ч при сроке 24 ч


def test_operations_dashboard_counts_match_overdue_filter(client):
    h = login(client, "analyst")
    ops = client.get("/api/operations?days=14", headers=h).json()
    assert ops["counts"]["open"] > 0 and ops["departments"]
    total = client.get("/api/items?days=0&overdue=1&page_size=1", headers=h).json()["total"]
    assert total == ops["counts"]["overdue"]
    assert all(i["overdue"] for i in ops["overdue"])
    one = client.get("/api/items?days=0&page_size=1", headers=h).json()["items"][0]
    assert "due_at" in one and "sla_hours" in one


def test_places_heatmap(client):
    data = client.get("/api/places?days=14", headers=login(client, "analyst")).json()
    assert data["columns"] and data["places"]
    p = data["places"][0]
    assert set(data["columns"]) == set(p["cells"]) and p["total"] >= p["negative"]
    assert any(x["kind"] == "district" for x in data["places"])


def _neg(i, dep, hours_ago, location="Кампус № 3"):
    now = datetime.now(timezone.utc)
    ts = (now - timedelta(hours=hours_ago)).isoformat(timespec="seconds")
    with db.tx() as conn:
        conn.execute(
            "INSERT INTO items(id, source_id, source_type, source_name, text, text_masked, published_at, collected_at, "
            "dedup_key, content_hash, department, sentiment, priority, priority_reasons, status, location, problem, updated_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (f"T{i}", "t", "telegram", "Тест", "Нет отопления в квартире холодно", "Нет отопления в квартире холодно",
             ts, ts, f"k{i}", f"h{i}", dep, "negative", "high", '["срочно: нет тепла"]', "Новое", location,
             "Нет отопления", ts),
        )


def test_spike_detection_and_notifications_sent_once():
    for i in range(6):
        _neg(i, "Питание", 2 + i)
    _neg(99, "Питание", 24 * 4)
    spikes = operations.spikes(ADMIN)
    s = next(x for x in spikes if x["department"] == "Питание")
    assert s["last_24h"] == 6 and s["ratio"] >= 2 and "Кампус № 3" in s["places"]
    msgs = []
    first = notify.check_and_notify(send=lambda t: msgs.append(t) or True)
    assert first["spikes"] >= 1 and first["critical"] >= 6
    assert any("Всплеск жалоб: Питание" in m for m in msgs)
    assert all("ИИН" not in m for m in msgs)
    again = notify.check_and_notify(send=lambda t: msgs.append(t) or True)
    assert again["spikes"] == 0 and again["critical"] == 0


def test_weekly_report_on_monday():
    monday = datetime(2026, 11, 2, 5, 0, tzinfo=timezone.utc)  # 10:00 по Казахстану
    msgs = []
    r = notify.check_and_notify(send=lambda t: msgs.append(t) or True, now=monday)
    assert r["weekly"] == 1 and any("Неделя в университете" in m for m in msgs)
    assert notify.check_and_notify(send=lambda t: True, now=monday)["weekly"] == 0


def test_reply_needs_confirmation_and_channel(client, monkeypatch):
    monkeypatch.setattr(settings, "telegram_bot_token", "x")
    sent = []
    monkeypatch.setattr(direct, "_api", lambda method, **kw: sent.append((method, kw)) or {"ok": True})
    upd = {"update_id": 7, "message": {"message_id": 9, "date": 1761700000, "text": "Во дворе на Кутузова не горит свет",
                                       "chat": {"id": 555, "type": "private"}, "from": {"id": 555}}}
    res = direct.handle_update(upd, send_ack=False)
    h = login(client, "analyst")
    draft = client.get(f"/api/items/{res.item_id}/reply-draft", headers=h).json()
    assert draft["text"] and draft["channel"] == "telegram"
    no = client.post(f"/api/items/{res.item_id}/reply", json={"text": "Здравствуйте"}, headers=h)
    assert no.status_code == 400 and not sent
    ok = client.post(f"/api/items/{res.item_id}/reply", json={"text": "Здравствуйте", "confirm": True}, headers=h)
    assert ok.status_code == 200 and sent[0][1]["chat_id"] == 555
    detail = client.get(f"/api/items/{res.item_id}", headers=h).json()
    assert detail["replies"][0]["status"] == "sent"
    assert client.post(f"/api/items/{res.item_id}/reply", json={"text": "x", "confirm": True},
                       headers=login(client, "viewer")).status_code == 403
