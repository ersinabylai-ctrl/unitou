"""Пользователи, роли и токены (ТЗ 3.6, 3.7.4, 3.8.6)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from dataclasses import dataclass
from typing import Any

from . import db
from .config import settings

ROLES = {
    "admin": "Администратор",
    "analyst": "Аналитик",
    "department": "Сотрудник подразделения",
    "viewer": "Просмотр",
    "teacher": "Преподаватель",
}
TOKEN_TTL = 12 * 3600


@dataclass
class User:
    username: str
    role: str
    department: str | None = None
    full_name: str | None = None

    @property
    def can_edit(self) -> bool:
        return self.role in ("admin", "analyst", "department")

    @property
    def can_read_direct(self) -> bool:
        return self.role in ("admin", "analyst", "department")

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"

    def to_dict(self) -> dict[str, Any]:
        return {
            "username": self.username,
            "role": self.role,
            "role_label": ROLES.get(self.role, self.role),
            "department": self.department,
            "full_name": self.full_name,
            "can_edit": self.can_edit,
            "can_read_direct": self.can_read_direct,
        }


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or os.urandom(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return "scrypt$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(digest).decode()


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt_b64, digest_b64 = stored.split("$")
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(digest_b64)
    except ValueError:
        return False
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return hmac.compare_digest(digest, expected)


def ensure_users() -> None:
    # INSERT OR IGNORE: недостающие учётные записи из BOOTSTRAP_USERS добавляются, пароли существующих не меняются.
    with db.tx() as conn:
        for spec in settings.bootstrap_users.split(";"):
            parts = [p.strip() for p in spec.split(":")]
            if len(parts) < 3 or parts[2] not in ROLES:
                continue
            username, password, role = parts[:3]
            dept = parts[3] if len(parts) > 3 else None
            conn.execute(
                "INSERT OR IGNORE INTO users(username, password_hash, role, department, full_name) "
                "VALUES (?,?,?,?,?)",
                (username, hash_password(password), role, dept, ROLES[role]),
            )


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(data: str) -> bytes:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


def issue_token(user: User) -> str:
    payload = _b64(json.dumps({"u": user.username, "exp": int(time.time()) + TOKEN_TTL}).encode())
    sig = _b64(hmac.new(settings.secret_key.encode(), payload.encode(), hashlib.sha256).digest())
    return f"{payload}.{sig}"


def user_from_token(token: str | None) -> User | None:
    if not token or "." not in token:
        return None
    payload, sig = token.rsplit(".", 1)
    expected = _b64(hmac.new(settings.secret_key.encode(), payload.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        data = json.loads(_unb64(payload))
    except (ValueError, json.JSONDecodeError):
        return None
    if data.get("exp", 0) < time.time():
        return None
    return get_user(data.get("u"))


def get_user(username: str | None) -> User | None:
    if not username:
        return None
    row = db.query_one("SELECT * FROM users WHERE username = ?", (username,))
    if not row:
        return None
    return User(row["username"], row["role"], row["department"], row["full_name"])


def authenticate(username: str, password: str) -> User | None:
    row = db.query_one("SELECT * FROM users WHERE username = ?", (username,))
    if not row or not verify_password(password, row["password_hash"]):
        return None
    return User(row["username"], row["role"], row["department"], row["full_name"])


HIDDEN_DIRECT = "Приватное обращение. Текст доступен только уполномоченным сотрудникам."


def scope_sql(user: User) -> tuple[str, list[Any]]:
    """Ограничение выборки по роли: сотрудник подразделения видит только свою сферу."""
    if user.role == "department" and user.department:
        return "department = ?", [user.department]
    if user.role == "teacher":
        # Преподаватель видит только учебные обращения и никогда — личные (Direct).
        return "department = ? AND is_direct = 0", [user.department or "Учебный процесс"]
    return "1 = 1", []


def present_item(item: dict[str, Any], user: User) -> dict[str, Any]:
    """Что можно показать пользователю. Исходный текст наружу не отдаётся никогда."""
    out = {k: v for k, v in item.items() if k not in ("text", "dedup_key", "content_hash", "author_hash")}
    out["text"] = item["text_masked"]
    out.pop("text_masked", None)
    out["priority_reasons"] = json.loads(item.get("priority_reasons") or "[]")
    out["is_direct"] = bool(item.get("is_direct"))
    out["is_relevant"] = bool(item.get("is_relevant"))
    out["needs_review"] = float(item.get("confidence") or 0) < settings.review_threshold
    if out["is_direct"]:
        out["url"] = None
        if not user.can_read_direct:
            out["text"] = HIDDEN_DIRECT
            out["location"] = None
            out["object"] = None
    return out
