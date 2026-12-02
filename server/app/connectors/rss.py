"""RSS/Atom-ленты: новости университета и Google Новости по запросам о Торайгыров университете (без ключей)."""

from __future__ import annotations

import html
import re
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from urllib.parse import quote

from ..pipeline import RawItem
from .base import Connector, parse_datetime

_TAG = re.compile(r"<[^>]+>")


def _text(value: str | None) -> str:
    return re.sub(r"\s+", " ", html.unescape(_TAG.sub(" ", value or ""))).strip()


def _date(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return parsedate_to_datetime(value).isoformat(timespec="seconds")
    except (TypeError, ValueError):
        return parse_datetime(value)


def parse_feed(xml_text: str) -> list[dict]:
    """Разбор RSS 2.0 и Atom. Возвращает title, summary, link, date, source."""
    root = ET.fromstring(xml_text.encode("utf-8") if isinstance(xml_text, str) else xml_text)
    out: list[dict] = []
    for item in root.iter("item"):
        source_el = item.find("source")
        out.append({
            "title": _text(item.findtext("title")),
            "summary": _text(item.findtext("description")),
            "link": (item.findtext("link") or "").strip(),
            "guid": (item.findtext("guid") or item.findtext("link") or "").strip(),
            "date": _date(item.findtext("pubDate")),
            "source": _text(source_el.text) if source_el is not None else None,
        })
    atom = "{http://www.w3.org/2005/Atom}"
    for entry in root.iter(f"{atom}entry"):
        link_el = entry.find(f"{atom}link")
        out.append({
            "title": _text(entry.findtext(f"{atom}title")),
            "summary": _text(entry.findtext(f"{atom}summary") or entry.findtext(f"{atom}content")),
            "link": link_el.get("href", "") if link_el is not None else "",
            "guid": (entry.findtext(f"{atom}id") or "").strip(),
            "date": parse_datetime(entry.findtext(f"{atom}published") or entry.findtext(f"{atom}updated")),
            "source": None,
        })
    return out


def google_news_url(query: str, lang: str = "ru", country: str = "KZ") -> str:
    return (f"https://news.google.com/rss/search?q={quote(query)}"
            f"&hl={lang}&gl={country}&ceid={country}:{lang}")


class RssConnector(Connector):
    """config: feeds — список адресов лент; либо queries — запросы для Google Новостей."""

    def feeds(self) -> list[str]:
        feeds = list(self.config.get("feeds") or [])
        for q in self.config.get("queries") or []:
            feeds.append(google_news_url(q, self.config.get("lang", "ru"), self.config.get("country", "KZ")))
        return feeds or [self.source["url"]]

    def fetch(self) -> list[RawItem]:
        max_items = int(self.config.get("max_items", 40))
        items: list[RawItem] = []
        seen: set[str] = set()
        for feed in self.feeds():
            for entry in parse_feed(self.get(feed))[:max_items]:
                key = entry["guid"] or entry["link"]
                if not entry["title"] or not entry["date"] or key in seen:
                    continue
                seen.add(key)
                title = entry["title"]
                # Google Новости добавляют « - Издание» в конец заголовка.
                outlet = entry["source"]
                if outlet and title.endswith(f" - {outlet}"):
                    title = title[: -len(outlet) - 3]
                summary = entry["summary"] if entry["summary"] and entry["summary"] not in entry["title"] else ""
                text = f"{title}. {summary}".strip(". ") if summary else title
                items.append(self.make(
                    text=text[:2000],
                    published_at=entry["date"],
                    external_id=key[:500],
                    url=entry["link"] or None,
                    author=outlet or self.source["name"],
                ))
            self.pause()
        return items
