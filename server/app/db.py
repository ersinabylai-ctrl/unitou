"""Хранилище на SQLite (модель данных ТЗ, раздел 7).

Для хакатона SQLite достаточно: один файл, без отдельного сервера.
Схема переносима на PostgreSQL без изменения API.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from .config import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    url TEXT,
    config TEXT NOT NULL DEFAULT '{}',
    enabled INTEGER NOT NULL DEFAULT 1,
    schedule_minutes INTEGER NOT NULL DEFAULT 60,
    last_run TEXT,
    last_status TEXT,
    last_error TEXT
);
CREATE TABLE IF NOT EXISTS clusters (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    summary TEXT,
    department TEXT NOT NULL,
    location TEXT,
    priority TEXT NOT NULL DEFAULT 'low',
    priority_score REAL NOT NULL DEFAULT 0,
    priority_reasons TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'Новое',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL,
    source_type TEXT NOT NULL,
    source_name TEXT NOT NULL,
    external_id TEXT,
    url TEXT,
    text TEXT NOT NULL,
    text_masked TEXT NOT NULL,
    published_at TEXT NOT NULL,
    collected_at TEXT NOT NULL,
    author_hash TEXT,
    language TEXT NOT NULL DEFAULT 'RU',
    location TEXT,
    object TEXT,
    reactions INTEGER NOT NULL DEFAULT 0,
    is_direct INTEGER NOT NULL DEFAULT 0,
    is_spam INTEGER NOT NULL DEFAULT 0,
    is_relevant INTEGER NOT NULL DEFAULT 1,
    dedup_key TEXT NOT NULL UNIQUE,
    content_hash TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT 'Прочее',
    topic TEXT,
    problem TEXT,
    appeal_type TEXT NOT NULL DEFAULT 'информация',
    sentiment TEXT NOT NULL DEFAULT 'neutral',
    sentiment_score REAL NOT NULL DEFAULT 0,
    confidence REAL NOT NULL DEFAULT 0,
    explanation TEXT,
    classified_by TEXT,
    priority TEXT NOT NULL DEFAULT 'low',
    priority_score REAL NOT NULL DEFAULT 0,
    priority_reasons TEXT NOT NULL DEFAULT '[]',
    priority_manual INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Новое',
    cluster_id TEXT REFERENCES clusters(id),
    transferred_at TEXT,
    resolved_at TEXT,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_published ON items(published_at);
CREATE INDEX IF NOT EXISTS idx_items_department ON items(department);
CREATE INDEX IF NOT EXISTS idx_items_cluster ON items(cluster_id);
CREATE INDEX IF NOT EXISTS idx_items_content ON items(content_hash);
CREATE TABLE IF NOT EXISTS item_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL,
    username TEXT NOT NULL,
    field TEXT NOT NULL,
    old_value TEXT,
    new_value TEXT,
    at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT,
    at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS collection_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    fetched INTEGER NOT NULL DEFAULT 0,
    added INTEGER NOT NULL DEFAULT 0,
    duplicates INTEGER NOT NULL DEFAULT 0,
    spam INTEGER NOT NULL DEFAULT 0,
    error TEXT
);
CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    department TEXT,
    full_name TEXT
);
CREATE TABLE IF NOT EXISTS direct_contacts (
    item_id TEXT PRIMARY KEY,
    channel TEXT NOT NULL,
    address TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL,
    username TEXT NOT NULL,
    text TEXT NOT NULL,
    channel TEXT,
    status TEXT NOT NULL,
    error TEXT,
    at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""

_lock = threading.RLock()
_local = threading.local()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _connect(path: str) -> sqlite3.Connection:
    if path != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, check_same_thread=False, timeout=30)
    conn.row_factory = sqlite3.Row
    # Встроенный lower() в SQLite не понимает кириллицу — регистрируем свой.
    conn.create_function("ulower", 1, lambda v: v.lower() if isinstance(v, str) else v, deterministic=True)
    conn.execute("PRAGMA foreign_keys = ON")
    if path != ":memory:":
        conn.execute("PRAGMA journal_mode = WAL")
    return conn


_shared: dict[str, sqlite3.Connection] = {}


def get_conn() -> sqlite3.Connection:
    path = settings.database_path
    with _lock:
        conn = _shared.get(path)
        if conn is None:
            conn = _connect(path)
            conn.executescript(SCHEMA)
            _shared[path] = conn
        return conn


def reset_connection() -> None:
    """Для тестов: закрыть и забыть соединение."""
    with _lock:
        for conn in _shared.values():
            conn.close()
        _shared.clear()


@contextmanager
def tx() -> Iterator[sqlite3.Connection]:
    conn = get_conn()
    with _lock:
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise


def query(sql: str, params: Any = ()) -> list[dict[str, Any]]:
    conn = get_conn()
    with _lock:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]


def query_one(sql: str, params: Any = ()) -> dict[str, Any] | None:
    rows = query(sql, params)
    return rows[0] if rows else None


def audit(username: str, action: str, details: dict[str, Any] | None = None) -> None:
    with tx() as conn:
        conn.execute(
            "INSERT INTO audit_log(username, action, details, at) VALUES (?,?,?,?)",
            (username, action, json.dumps(details or {}, ensure_ascii=False), now_iso()),
        )


def kv_get(key: str, default: str | None = None) -> str | None:
    row = query_one("SELECT value FROM kv WHERE key = ?", (key,))
    return row["value"] if row else default


def kv_set(key: str, value: str) -> None:
    with tx() as conn:
        conn.execute(
            "INSERT INTO kv(key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )
