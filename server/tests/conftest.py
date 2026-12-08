import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.setdefault("GEMINI_API_KEY", "")
os.environ["SEED_DEMO"] = "0"
# Тесты не зависят от .env разработчика: свои учётные записи и выключенный сбор.
TEST_USERS = "admin:admin:admin;analyst:analyst:analyst;dorm:dorm:department:Общежития;teacher:teacher:teacher:Учебный процесс;viewer:viewer:viewer"
os.environ["BOOTSTRAP_USERS"] = TEST_USERS
os.environ["COLLECT_ENABLED"] = "false"
os.environ["TELEGRAM_BOT_TOKEN"] = ""

from app import db  # noqa: E402
from app.config import settings  # noqa: E402


@pytest.fixture(autouse=True)
def fresh_db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "test.db"))
    monkeypatch.setattr(settings, "gemini_api_key", "")
    monkeypatch.setattr(settings, "gemini_extra_keys", [])
    from app import ai_settings  # noqa: E402
    monkeypatch.setattr(ai_settings, "_ui_keys", [])
    monkeypatch.setattr(settings, "seed_demo", False)
    monkeypatch.setattr(settings, "bootstrap_users", TEST_USERS)
    monkeypatch.setattr(settings, "gemini_min_interval", 0)
    monkeypatch.setattr(settings, "telegram_bot_token", "")
    monkeypatch.setattr(settings, "telegram_webhook_secret", "")
    db.reset_connection()
    yield
    db.reset_connection()
