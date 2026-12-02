"""Настройки сервера. Все секреты читаются из окружения (.env), не из кода."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv(path: Path) -> None:
    """Минимальный загрузчик .env без внешних зависимостей."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


_load_dotenv(BASE_DIR / ".env")
_load_dotenv(BASE_DIR.parent / ".env")


def _bool(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return default


KEYS_FILE = BASE_DIR.parent / "gemini_keys.txt"


def _extra_gemini_keys() -> list[str]:
    keys = [os.environ.get(f"GEMINI_API_KEY_{i}", "").strip() for i in range(2, 6)]
    path = Path(os.environ.get("GEMINI_KEYS_FILE", str(KEYS_FILE)))
    if path.exists():
        for raw in path.read_text(encoding="utf-8-sig").splitlines():
            line = raw.strip()
            if line and not line.startswith("#"):
                keys.append(line.split("=", 1)[-1].strip().strip('"').strip("'"))
    return [k for k in keys if k]


@dataclass
class Settings:
    database_path: str = field(
        default_factory=lambda: os.environ.get(
            "DATABASE_PATH", str(BASE_DIR / "data" / "unitou.db")
        )
    )
    secret_key: str = field(
        default_factory=lambda: os.environ.get("SECRET_KEY", "dev-secret-change-me")
    )
    gemini_api_key: str = field(
        default_factory=lambda: os.environ.get("GEMINI_API_KEY", "").strip()
    )
    gemini_model: str = field(
        default_factory=lambda: os.environ.get("GEMINI_MODEL", "gemini-3.6-flash")
    )
    gemini_timeout: float = field(
        default_factory=lambda: _float("GEMINI_TIMEOUT", 20.0)
    )
    gemini_min_interval: float = field(
        default_factory=lambda: _float("GEMINI_MIN_INTERVAL", 4.5)
    )
    llm_max_per_run: int = field(
        default_factory=lambda: _int("LLM_MAX_PER_RUN", 40)
    )
    whatsapp_access_token: str = field(
        default_factory=lambda: os.environ.get("WHATSAPP_ACCESS_TOKEN", "").strip()
    )
    whatsapp_verify_token: str = field(
        default_factory=lambda: os.environ.get("WHATSAPP_VERIFY_TOKEN", "").strip()
    )
    whatsapp_phone_id: str = field(
        default_factory=lambda: os.environ.get("WHATSAPP_PHONE_NUMBER_ID", "").strip()
    )
    # Сроки решения по приоритету, часы (дашборд 7, SLA).
    sla_high_hours: int = field(default_factory=lambda: _int("SLA_HIGH_HOURS", 24))
    sla_medium_hours: int = field(default_factory=lambda: _int("SLA_MEDIUM_HOURS", 72))
    sla_low_hours: int = field(default_factory=lambda: _int("SLA_LOW_HOURS", 168))
    # Всплеск: не меньше N негативных за сутки и в K раз больше среднего за неделю.
    spike_min_count: int = field(default_factory=lambda: _int("SPIKE_MIN_COUNT", 3))
    spike_ratio: float = field(default_factory=lambda: _float("SPIKE_RATIO", 2.0))
    # Куда слать оповещения и недельный отчёт: id чата/группы руководства (бот должен быть в ней).
    alert_chat_id: str = field(default_factory=lambda: os.environ.get("ALERT_CHAT_ID", "").strip())
    review_threshold: float = field(
        default_factory=lambda: _float("REVIEW_THRESHOLD", 0.6)
    )
    collect_enabled: bool = field(
        default_factory=lambda: _bool("COLLECT_ENABLED", False)
    )
    collect_interval_minutes: int = field(
        default_factory=lambda: _int("COLLECT_INTERVAL_MINUTES", 60)
    )
    telegram_bot_token: str = field(
        default_factory=lambda: os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    )
    telegram_webhook_secret: str = field(
        default_factory=lambda: os.environ.get("TELEGRAM_WEBHOOK_SECRET", "").strip()
    )
    direct_auto_ack: bool = field(
        default_factory=lambda: _bool("DIRECT_AUTO_ACK", True)
    )
    direct_retention_days: int = field(
        default_factory=lambda: _int("DIRECT_RETENTION_DAYS", 90)
    )
    seed_demo: bool = field(default_factory=lambda: _bool("SEED_DEMO", True))
    cors_origins: list[str] = field(
        default_factory=lambda: [
            o.strip()
            for o in os.environ.get(
                "CORS_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173"
            ).split(",")
            if o.strip()
        ]
    )
    static_dir: str = field(
        default_factory=lambda: os.environ.get(
            "STATIC_DIR", str(BASE_DIR.parent / "dist")
        )
    )
    # Пользователи по умолчанию: login:password:role[:department]; через точку с запятой.
    bootstrap_users: str = field(
        default_factory=lambda: os.environ.get(
            "BOOTSTRAP_USERS",
            # Администрация — одна учётная запись; роли analyst / department / viewer можно добавить здесь же.
            "admin:admin:admin;teacher:teacher:teacher:Учебный процесс",
        )
    )

    @property
    def gemini_models(self) -> list[str]:
        """GEMINI_MODELS через запятую; иначе GEMINI_MODEL и запасные модели с большей бесплатной квотой."""
        raw = os.environ.get("GEMINI_MODELS", "").strip()
        chain = [m.strip() for m in raw.split(",") if m.strip()] if raw else []
        if not chain:
            # Сначала облегчённые модели: у них заметно больше бесплатных запросов в сутки.
            chain = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite",
                     self.gemini_model, "gemini-2.5-flash"]
        seen: list[str] = []
        for m in chain:
            if m not in seen:
                seen.append(m)
        return seen

    # Запасные ключи: GEMINI_API_KEY_2, GEMINI_API_KEY_3 и файл gemini_keys.txt в корне проекта
    # (по ключу на строку). Когда у ключа кончается бесплатная квота, запрос уходит следующему.
    gemini_extra_keys: list[str] = field(default_factory=lambda: _extra_gemini_keys())

    @property
    def gemini_keys(self) -> list[str]:
        keys: list[str] = []
        for k in [self.gemini_api_key, *self.gemini_extra_keys]:
            k = (k or "").strip()
            if k and k not in keys:
                keys.append(k)
        return keys

    @property
    def llm_enabled(self) -> bool:
        return bool(self.gemini_keys)


settings = Settings()
