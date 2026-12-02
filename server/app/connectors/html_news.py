"""Новостные сайты и порталы: список ссылок → статьи с метатегами."""

from __future__ import annotations

import re
from urllib.parse import urljoin

from bs4 import BeautifulSoup

from ..pipeline import RawItem
from .base import Connector, parse_datetime


def extract_links(html: str, base_url: str, pattern: str) -> list[str]:
    soup = BeautifulSoup(html, "html.parser")
    rx = re.compile(pattern)
    seen: list[str] = []
    for a in soup.select("a[href]"):
        href = urljoin(base_url, a["href"]).split("#")[0].rstrip("/")
        if rx.match(href) and href not in seen:
            seen.append(href)
    return seen


def parse_article(html: str, body_selector: str | None = None) -> dict | None:
    soup = BeautifulSoup(html, "html.parser")

    def meta(*names: str) -> str | None:
        for n in names:
            el = soup.find("meta", attrs={"property": n}) or soup.find("meta", attrs={"name": n}) \
                or soup.find("meta", attrs={"itemprop": n})
            if el and el.get("content"):
                return el["content"].strip()
        return None

    title = meta("og:title") or (soup.title.get_text(strip=True) if soup.title else None)
    date = meta("article:published_time", "datePublished", "pubdate")
    if not date:
        t = soup.select_one("time[datetime]")
        date = t["datetime"] if t else None
    body = ""
    if body_selector:
        el = soup.select_one(body_selector)
        body = el.get_text(" ", strip=True) if el else ""
    if not body:
        body = meta("og:description", "description") or ""
    published = parse_datetime(date)
    if not title or not published:
        return None
    text = re.sub(r"\s+", " ", f"{title}. {body}").strip()
    return {"title": title, "text": text[:2000], "published_at": published}


class HtmlNewsConnector(Connector):
    def fetch(self) -> list[RawItem]:
        pattern = self.config["link_pattern"]
        max_items = int(self.config.get("max_items", 10))
        links: list[str] = []
        for list_url in self.config.get("list_urls") or [self.source["url"]]:
            for link in extract_links(self.get(list_url), list_url, pattern):
                if link not in links:
                    links.append(link)
            self.pause()
        items: list[RawItem] = []
        for link in links[:max_items]:
            try:
                art = parse_article(self.get(link), self.config.get("body_selector"))
            except Exception:
                art = None
            if art:
                items.append(
                    self.make(
                        text=art["text"],
                        published_at=art["published_at"],
                        external_id=link,
                        url=link,
                        author=self.source["name"],
                    )
                )
            self.pause()
        return items
