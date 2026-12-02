from __future__ import annotations

import json
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import requests

from ..pipeline import RawItem

USER_AGENT = "UniTOUBot/0.2 (+student project; public pages only)"
KZ_TZ = timezone(timedelta(hours=5))  # Казахстан: единый часовой пояс UTC+5


class Connector:
    """Базовый коннектор: только публичные страницы, без обхода авторизации (ТЗ 3.1.1)."""

    def __init__(self, source: dict[str, Any], session: Any = None):
        self.source = source
        cfg = source.get("config") or {}
        self.config: dict[str, Any] = json.loads(cfg) if isinstance(cfg, str) else dict(cfg)
        self.session = session or requests.Session()
        if hasattr(self.session, "headers"):
            self.session.headers.update({"User-Agent": USER_AGENT, "Accept-Language": "ru,kk;q=0.8"})

    def get(self, url: str) -> str:
        resp = self.session.get(url, timeout=20)
        resp.raise_for_status()
        resp.encoding = resp.encoding or "utf-8"
        return resp.text

    def pause(self) -> None:
        delay = float(self.config.get("delay_seconds", 0))
        if delay > 0:
            time.sleep(delay)

    def make(self, **kwargs: Any) -> RawItem:
        return RawItem(
            source_id=self.source["id"],
            source_type=self.source["type"],
            source_name=self.source["name"],
            **kwargs,
        )

    def fetch(self) -> list[RawItem]:  # pragma: no cover - интерфейс
        raise NotImplementedError


def parse_datetime(value: str | None) -> str | None:
    """ISO, «2026-10-29 12:53:36» (время Казахстана) и т.п. → ISO с поясом."""
    if not value:
        return None
    v = value.strip().replace("Z", "+00:00")
    for candidate in (v, v.replace(" ", "T", 1)):
        try:
            dt = datetime.fromisoformat(candidate)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=KZ_TZ)
            return dt.isoformat(timespec="seconds")
        except ValueError:
            continue
    return None


def parse_count(value: str | None) -> int:
    """«1.2K» → 1200."""
    if not value:
        return 0
    v = value.strip().upper().replace(",", ".").replace(" ", "")
    mult = 1
    if v.endswith("K"):
        mult, v = 1000, v[:-1]
    elif v.endswith("M"):
        mult, v = 1_000_000, v[:-1]
    try:
        return int(float(v) * mult)
    except ValueError:
        return 0
