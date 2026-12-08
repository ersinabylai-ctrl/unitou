"""Коннекторы источников. Новый источник = новый класс с методом fetch() (ТЗ 4, расширяемость)."""

from __future__ import annotations

from typing import Any

from .base import Connector
from .html_news import HtmlNewsConnector
from .rss import RssConnector
from .social import InstagramConnector, SourceNotConfigured, VkWallConnector, XSearchConnector  # noqa: F401 — SourceNotConfigured: для collector
from .telegram import TelegramChannelConnector

REGISTRY: dict[str, type[Connector]] = {
    "telegram": TelegramChannelConnector,
    "html": HtmlNewsConnector,
    "rss": RssConnector,
    "instagram": InstagramConnector,
    "x": XSearchConnector,
    "vk": VkWallConnector,
}

# Что нужно источнику для работы — показывается в интерфейсе.
REQUIREMENTS: dict[str, str] = {
    "instagram": "INSTAGRAM_ACCESS_TOKEN и INSTAGRAM_USER_ID (Instagram Business через Meta Graph API)",
    "x": "X_BEARER_TOKEN (X API платный: около $0,005 за каждый прочитанный пост)",
    "vk": "VK_SERVICE_TOKEN (сервисный ключ приложения VK, бесплатно)",
    "direct": "TELEGRAM_BOT_TOKEN или WHATSAPP_ACCESS_TOKEN",
}
TOKEN_ENV: dict[str, tuple[str, ...]] = {
    "instagram": ("INSTAGRAM_ACCESS_TOKEN", "INSTAGRAM_USER_ID"),
    "x": ("X_BEARER_TOKEN",),
    "vk": ("VK_SERVICE_TOKEN",),
}

# Источники Торайгыров университета (адреса взяты с официального сайта tou.edu.kz, ноябрь 2026):
# - t.me/s/tou_edu — канал университета; t.me/s/tou_edu_kz — канал факультета компьютерных наук;
# - Google Новости по запросам о Торайгыров университете — RSS без ключей;
# - instagram.com/toraighyrov.university — включается после ввода токена Instagram.
# Студенты пишут напрямую в Telegram-бот университета (Direct). Администратор добавляет
# другие каналы (факультетов, студсовета, общежитий) прямо на странице «Источники данных».
DEFAULT_SOURCES: list[dict[str, Any]] = [
    {
        "id": "google_news",
        "type": "rss",
        "name": "Google Новости · Торайгыров университет",
        "url": "https://news.google.com/",
        "config": {"queries": ["Торайгыров университет", "Торайғыров университеті", "Toraighyrov University"],
                   "max_items": 40},
    },
    {
        "id": "tg_tou_edu",
        "type": "telegram",
        "name": "Telegram · Торайгыров университет",
        "url": "https://t.me/s/tou_edu",
        "config": {"channel": "tou_edu", "pages": 2},
    },
    {
        "id": "tg_tou_edu_kz",
        "type": "telegram",
        "name": "Telegram · Факультет компьютерных наук",
        "url": "https://t.me/s/tou_edu_kz",
        "config": {"channel": "tou_edu_kz", "pages": 2},
    },
    {
        "id": "instagram",
        "type": "instagram",
        "name": "Instagram · аккаунты университета",
        "url": "https://www.instagram.com/toraighyrov.university",
        "config": {"usernames": ["toraighyrov.university"]},
    },
    {
        "id": "x_search",
        "type": "x",
        "name": "X (Twitter) · поиск «Торайгыров университет»",
        "url": "https://x.com/search?q=Toraighyrov%20University",
        "config": {"query": "(\"Торайгыров университет\" OR \"Toraighyrov University\") -is:retweet", "max_items": 50},
    },
    {
        "id": "vk",
        "type": "vk",
        "name": "ВКонтакте · сообщества университета",
        "url": "https://vk.com/psukz",
        "config": {"domains": ["psukz"]},
    },
]


def build(source: dict[str, Any], session: Any = None) -> Connector:
    cls = REGISTRY.get(source["type"])
    if cls is None:
        raise ValueError(f"Неизвестный тип источника: {source['type']}")
    return cls(source, session=session)
