import io

import pytest
from docx import Document
from starlette.testclient import TestClient

from app import crypto, db, direct, seed
from app.api import create_app
from app.classifier import classify_rules


@pytest.fixture()
def client():
    app = create_app(start_background=False)
    seed.seed()
    return TestClient(app)


def login(client, username):
    r = client.post("/api/auth/login", json={"username": username, "password": username})
    return {"Authorization": "Bearer " + r.json()["token"]}


def test_direct_text_encrypted_at_rest(client):
    rows = db.query("SELECT text, text_masked FROM items WHERE is_direct = 1")
    assert rows and all(crypto.is_encrypted(r["text"]) for r in rows)
    assert crypto.decrypt(crypto.encrypt("Нет света, ИИН 900101400123")) == "Нет света, ИИН 900101400123"
    public = db.query("SELECT text FROM items WHERE is_direct = 0 LIMIT 3")
    assert all(not crypto.is_encrypted(r["text"]) for r in public)


def test_instagram_direct_webhook(client, monkeypatch):
    monkeypatch.setenv("INSTAGRAM_VERIFY_TOKEN", "ig")
    assert client.get("/api/direct/instagram?hub.mode=subscribe&hub.verify_token=ig&hub.challenge=7").text == "7"
    payload = {"entry": [{"messaging": [
        {"sender": {"id": "1789"}, "timestamp": 1761700000000,
         "message": {"mid": "m1", "text": "Не вывозят мусор на Кутузова, мой телефон 87011234567"}},
        {"sender": {"id": "университет"}, "timestamp": 1761700000000, "message": {"mid": "m2", "text": "Ответ", "is_echo": True}},
    ]}]}
    assert client.post("/api/direct/instagram", json=payload).status_code == 200
    row = db.query_one("SELECT * FROM items WHERE external_id = 'ig:m1'")
    assert row["is_direct"] == 1 and crypto.is_encrypted(row["text"]) and "87011234567" not in row["text_masked"]
    assert not db.query_one("SELECT * FROM items WHERE external_id = 'ig:m2'")
    monkeypatch.setenv("INSTAGRAM_ACCESS_TOKEN", "t")
    assert direct.reply_channel(row) == "instagram"


def test_taxonomy_admin_keywords_change_classification(client):
    text = "Опять сломали скамейку возле главного корпуса"
    h = login(client, "admin")
    r = client.put("/api/taxonomy/Студенческая жизнь", json={"keywords": ["скамейк"], "topics": ["скамейки"], "responsible": "Студсовет"}, headers=h)
    assert r.status_code == 200
    assert classify_rules(text).department == "Студенческая жизнь"
    data = client.get("/api/taxonomy", headers=login(client, "viewer")).json()
    dep = next(d for d in data["departments"] if d["name"] == "Студенческая жизнь")
    assert "скамейк" in dep["custom_keywords"] and dep["responsible"]
    assert client.put("/api/taxonomy/Студенческая жизнь", json={"keywords": []}, headers=login(client, "analyst")).status_code == 403
    assert client.put("/api/taxonomy/Нет", json={}, headers=h).status_code == 404


def test_sentiment_dashboard(client):
    d = client.get("/api/sentiment?days=14", headers=login(client, "analyst")).json()
    assert d["days"] and d["departments"] and d["words"] and d["now"]["total"] > 0
    assert all(-100 <= x["mood"] <= 100 for x in d["days"])


def test_docx_report_and_sources_summary(client):
    h = login(client, "analyst")
    r = client.get("/api/report.docx?period=week", headers=h)
    assert r.status_code == 200
    text = "\n".join(p.text for p in Document(io.BytesIO(r.content)).paragraphs)
    assert "По подразделениям" in text and "Торайгыров" in text
    s = client.get("/api/sources", headers=h).json()["summary"]
    assert s["total"] > 0 and 0 <= s["direct_share"] <= 100


def test_admin_sets_gemini_key_in_ui(client, monkeypatch):
    from app import ai_settings
    from app.config import settings
    monkeypatch.setattr(settings, "gemini_api_key", "")
    monkeypatch.setattr(ai_settings, "start_relabel", lambda limit=None: False)

    class R:
        def __init__(self, code):
            self.status_code = code

    calls = []
    monkeypatch.setattr(ai_settings.requests, "get", lambda *a, **k: calls.append(k["headers"]["x-goog-api-key"]) or R(400 if "bad" in k["headers"]["x-goog-api-key"] else 200))
    h = login(client, "admin")
    assert client.get("/api/settings/ai", headers=h).json()["enabled"] is False
    assert client.put("/api/settings/ai", json={"key": "bad-key-0123456789abcdef"}, headers=h).status_code == 400
    assert client.put("/api/settings/ai", json={"key": "AIza short"}, headers=h).status_code == 400
    ok = client.put("/api/settings/ai", json={"key": "AIzaGoodKey0123456789abcdef"}, headers=h).json()
    assert ok["enabled"] and ok["hint"] == "…cdef" and "AIza" not in str(ok)
    assert ok["key_states"][0]["origin"] == "ui" and ok["key_states"][0]["removable"]
    assert settings.llm_enabled and "AIzaGoodKey0123456789abcdef" in db.kv_get("gemini_ui_keys")
    # Тот же ключ второй раз не добавляется; запасной ключ (вставлен как строка из .env) — добавляется.
    assert client.put("/api/settings/ai", json={"key": "AIzaGoodKey0123456789abcdef"}, headers=h).status_code == 400
    two = client.put("/api/settings/ai", json={"key": 'GEMINI_API_KEY="AIzaSpareKey0123456789wxyz"'}, headers=h).json()
    assert two["keys"] == 2 and [k["hint"] for k in two["key_states"]] == ["…cdef", "…wxyz"]
    # После перезапуска сервера ключи с сайта подключаются снова.
    monkeypatch.setattr(settings, "gemini_extra_keys", [])
    monkeypatch.setattr(ai_settings, "_ui_keys", [])
    ai_settings.load_saved_key()
    assert settings.gemini_keys == ["AIzaGoodKey0123456789abcdef", "AIzaSpareKey0123456789wxyz"]
    assert client.get("/api/settings/ai", headers=login(client, "analyst")).status_code == 403
    one = client.delete("/api/settings/ai?hint=…cdef", headers=h).json()
    assert one["keys"] == 1 and one["hint"] == "…wxyz"
    assert client.delete("/api/settings/ai", headers=h).json()["enabled"] is False and not settings.llm_enabled


def test_ai_test_action_and_relabel(client, monkeypatch):
    from app import ai_settings, classifier
    from app.config import settings
    from test_core import FakeResp, FakeSession, gemini_payload

    h = login(client, "admin")
    assert client.post("/api/settings/ai", json={"action": "test"}, headers=h).status_code == 400
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    monkeypatch.setenv("GEMINI_MODELS", "model-a")
    payload = gemini_payload({"department": "Общежития", "topic": "горячая вода", "problem": "нет горячей воды",
                              "appeal_type": "жалоба", "sentiment": "negative", "sentiment_score": -0.6,
                              "confidence": 0.9, "language": "RU", "is_spam": False, "is_relevant": True,
                              "explanation": "Вода в общежитии."})
    real_call = classifier.call_gemini
    monkeypatch.setattr(classifier, "call_gemini", lambda *a, **k: real_call(*a, **{**k, "session": FakeSession([FakeResp(200, payload)])}))
    r = client.post("/api/settings/ai", json={"action": "test"}, headers=h).json()
    assert r["ok"] and r["model"] == "model-a" and r["department"] == "Общежития"
    # Без записей, разобранных по словам, переразметка не запускается.
    r = client.post("/api/settings/ai", json={"action": "relabel"}, headers=h).json()
    assert r["relabel_started"] is False and r["pending"] == 0
    # Пустой POST — проверка ключей, как раньше.
    monkeypatch.setattr(ai_settings, "check_key", lambda key, session=None: None)
    assert client.post("/api/settings/ai", headers=h).json()["enabled"] is True


def test_second_gemini_key_used_when_first_is_out_of_quota(monkeypatch, tmp_path):
    from app import classifier, config
    from app.classifier import classify
    from app.config import settings
    from test_core import FakeResp, FakeSession, QuotaResp, gemini_payload

    keys_file = tmp_path / "gemini_keys.txt"
    keys_file.write_text("# ключи\nGEMINI_API_KEY=key-two\n\nkey-three\n", encoding="utf-8")
    monkeypatch.setenv("GEMINI_KEYS_FILE", str(keys_file))
    monkeypatch.setattr(settings, "gemini_api_key", "key-one")
    monkeypatch.setattr(settings, "gemini_extra_keys", config._extra_gemini_keys())
    assert settings.gemini_keys == ["key-one", "key-two", "key-three"]
    monkeypatch.setenv("GEMINI_MODELS", "model-a")
    monkeypatch.setattr(classifier, "_blocked_until", {})
    monkeypatch.setattr("app.classifier.time.sleep", lambda s: None)
    ok = gemini_payload({"department": "Общежития", "topic": "вода", "problem": "нет воды", "appeal_type": "жалоба",
                         "sentiment": "negative", "sentiment_score": -0.7, "confidence": 0.9, "language": "RU",
                         "is_spam": False, "is_relevant": True, "explanation": "Вода — общежития."})
    session = FakeSession([QuotaResp(429, {}), FakeResp(200, ok)])
    r = classify("Нет воды", session=session)
    assert r.classified_by == "gemini:model-a"
    assert [c["headers"]["x-goog-api-key"] for c in session.calls] == ["key-one", "key-two"]
    # Страница «Источники данных» показывает, что первый ключ на паузе, а второй работает.
    states = classifier.key_states()
    assert [s["state"] for s in states] == ["quota", "ok", "ok"]
    assert states[0]["until"] and states[1]["last_ok"]


def test_login_screen_hints_only_default_passwords(client, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "bootstrap_users", "admin:admin:admin;boss:Secret-42:analyst")
    data = client.get("/api/health").json()
    assert data["demo_logins"] == [{"login": "admin", "password": "admin", "role": "admin"}]


def test_build_files_served_and_spa_fallback(tmp_path, monkeypatch):
    """Планы этажей (floors/*.svg) и favicon отдаются файлами; прочие адреса — страница приложения."""
    from starlette.testclient import TestClient
    from app.api import create_app
    from app.config import settings

    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "floors").mkdir()
    (dist / "index.html").write_text("<!doctype html><title>app</title>", encoding="utf-8")
    (dist / "floors" / "floor1.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("nope", encoding="utf-8")
    monkeypatch.setattr(settings, "static_dir", str(dist))
    c = TestClient(create_app(start_background=False))
    r = c.get("/floors/floor1.svg")
    assert r.status_code == 200 and r.headers["content-type"].startswith("image/svg") and "<svg" in r.text
    assert "<title>app</title>" in c.get("/student").text
    assert "<title>app</title>" in c.get("/floors/nope.svg").text
    assert "nope" not in c.get("/..%2Fsecret.txt").text
