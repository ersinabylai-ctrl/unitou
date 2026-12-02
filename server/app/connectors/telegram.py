"""Публичные Telegram-каналы через веб-просмотр t.me/s/<канал> (без авторизации)."""

from __future__ import annotations

from bs4 import BeautifulSoup

from ..pipeline import RawItem
from .base import Connector, parse_count, parse_datetime


def parse_channel_page(html: str) -> tuple[list[dict], str | None]:
    soup = BeautifulSoup(html, "html.parser")
    posts = []
    for msg in soup.select(".tgme_widget_message[data-post]"):
        post = msg.get("data-post", "")
        text_el = msg.select_one(".tgme_widget_message_text")
        text = text_el.get_text("\n", strip=True) if text_el else ""
        if not text:
            continue  # фото без подписи, служебные сообщения
        time_el = msg.select_one("time[datetime]")
        views_el = msg.select_one(".tgme_widget_message_views")
        posts.append(
            {
                "post": post,
                "text": text,
                "date": time_el["datetime"] if time_el else None,
                "views": parse_count(views_el.get_text() if views_el else None),
            }
        )
    ids = [int(p["post"].rsplit("/", 1)[-1]) for p in posts if p["post"].rsplit("/", 1)[-1].isdigit()]
    before = str(min(ids)) if ids else None
    return posts, before


class TelegramChannelConnector(Connector):
    def fetch(self) -> list[RawItem]:
        channel = self.config["channel"]
        pages = int(self.config.get("pages", 1))
        url = f"https://t.me/s/{channel}"
        items: list[RawItem] = []
        for _ in range(pages):
            posts, before = parse_channel_page(self.get(url))
            for p in posts:
                published = parse_datetime(p["date"])
                if not published:
                    continue
                # Реакции на канал недоступны без API; используем просмотры как охват (/100).
                items.append(
                    self.make(
                        text=p["text"],
                        published_at=published,
                        external_id=p["post"],
                        url=f"https://t.me/{p['post']}",
                        author=channel,
                        reactions=p["views"] // 100,
                    )
                )
            if not before:
                break
            url = f"https://t.me/s/{channel}?before={before}"
            self.pause()
        return items
