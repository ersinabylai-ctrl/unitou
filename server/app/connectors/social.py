"""Соцсети через официальные API. Работают только с токенами владельцев доступа (ТЗ 3.1.1).

- Instagram: Graph API Business Discovery — публичные посты бизнес-аккаунтов (например,
  университета, студенческих пабликов). Нужен токен своего Instagram Business/Creator-аккаунта.
- X (Twitter): API v2 Recent Search — нужен Bearer-токен платного тарифа.
- ВКонтакте: метод wall.get — нужен сервисный ключ приложения VK (бесплатно).
Без токена источник получает статус «нужен токен» и не опрашивается.
"""

from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any

from ..pipeline import RawItem
from .base import Connector, parse_datetime


class SourceNotConfigured(RuntimeError):
    """Нет токена или настроек — это не ошибка коннектора."""


def _env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SourceNotConfigured(f"нужен {name} в настройках сервера")
    return value


class InstagramConnector(Connector):
    API = "https://graph.facebook.com/v26.0"

    def fetch(self) -> list[RawItem]:
        token = _env("INSTAGRAM_ACCESS_TOKEN")
        user_id = _env("INSTAGRAM_USER_ID")
        usernames = self.config.get("usernames") or []
        if not usernames:
            raise SourceNotConfigured("укажите usernames — публичные бизнес-аккаунты для отслеживания")
        items: list[RawItem] = []
        for username in usernames:
            fields = (f"business_discovery.username({username})"
                      "{media.limit(25){id,caption,timestamp,permalink,like_count,comments_count}}")
            resp = self.session.get(f"{self.API}/{user_id}", params={"fields": fields, "access_token": token},
                                    timeout=20)
            resp.raise_for_status()
            media = (resp.json().get("business_discovery") or {}).get("media", {}).get("data", [])
            for m in media:
                caption = (m.get("caption") or "").strip()
                published = parse_datetime((m.get("timestamp") or "").replace("+0000", "+00:00"))
                if not caption or not published:
                    continue
                items.append(self.make(
                    text=caption[:2000], published_at=published, external_id=f"ig:{m['id']}",
                    url=m.get("permalink"), author=username,
                    reactions=int(m.get("like_count") or 0) + int(m.get("comments_count") or 0),
                ))
            self.pause()
        return items


class XSearchConnector(Connector):
    API = "https://api.x.com/2/tweets/search/recent"

    def fetch(self) -> list[RawItem]:
        bearer = _env("X_BEARER_TOKEN")
        query = self.config.get("query") or "(\"Торайгыров университет\" OR Toraighyrov) -is:retweet"
        resp = self.session.get(
            self.API,
            params={"query": query, "max_results": max(10, int(self.config.get("max_items", 20))),
                    "tweet.fields": "created_at,public_metrics,author_id"},
            headers={"Authorization": f"Bearer {bearer}"},
            timeout=20,
        )
        resp.raise_for_status()
        items: list[RawItem] = []
        for t in resp.json().get("data", []):
            published = parse_datetime((t.get("created_at") or "").replace("Z", "+00:00"))
            if not published:
                continue
            metrics: dict[str, Any] = t.get("public_metrics") or {}
            items.append(self.make(
                text=t.get("text", "")[:2000], published_at=published, external_id=f"x:{t['id']}",
                url=f"https://x.com/i/web/status/{t['id']}", author=t.get("author_id"),
                reactions=sum(int(metrics.get(k) or 0) for k in ("like_count", "reply_count", "retweet_count")),
            ))
        return items


class VkWallConnector(Connector):
    API = "https://api.vk.com/method/wall.get"

    def fetch(self) -> list[RawItem]:
        token = _env("VK_SERVICE_TOKEN")
        domains = self.config.get("domains") or []
        if not domains:
            raise SourceNotConfigured("укажите domains — короткие имена публичных сообществ VK")
        items: list[RawItem] = []
        for domain in domains:
            resp = self.session.get(self.API, params={"domain": domain, "count": int(self.config.get("max_items", 30)),
                                                      "access_token": token, "v": "5.199"}, timeout=20)
            resp.raise_for_status()
            data = resp.json()
            if "error" in data:
                raise RuntimeError(f"VK: {data['error'].get('error_msg')}")
            for post in data.get("response", {}).get("items", []):
                text = (post.get("text") or "").strip()
                if not text:
                    continue
                published = datetime.fromtimestamp(int(post["date"]), tz=timezone.utc).isoformat()
                reactions = sum(int((post.get(k) or {}).get("count") or 0) for k in ("likes", "comments", "reposts"))
                items.append(self.make(
                    text=text[:2000], published_at=published, external_id=f"vk:{post['owner_id']}_{post['id']}",
                    url=f"https://vk.com/wall{post['owner_id']}_{post['id']}", author=domain, reactions=reactions,
                ))
            self.pause()
        return items
