from app import collector, db
from app.connectors.base import parse_count, parse_datetime
from app.connectors.html_news import extract_links, parse_article
from app.connectors.telegram import parse_channel_page

TG_HTML = """
<div class="tgme_widget_message" data-post="pavlodarnewskz/101">
  <div class="tgme_widget_message_text">В микрорайоне Усольский <b>нет горячей воды</b> с утра</div>
  <span class="tgme_widget_message_views">1.2K</span>
  <time datetime="2026-10-28T08:41:46+00:00"></time>
</div>
<div class="tgme_widget_message" data-post="pavlodarnewskz/102">
  <div class="tgme_widget_message_photo"></div>
  <time datetime="2026-10-28T09:00:00+00:00"></time>
</div>
<div class="tgme_widget_message" data-post="pavlodarnewskz/103">
  <div class="tgme_widget_message_text">Спасибо за новый сквер!</div>
  <span class="tgme_widget_message_views">340</span>
  <time datetime="2026-10-28T10:00:00+00:00"></time>
</div>
"""

ARTICLE_HTML = """
<html><head>
<meta property="og:title" content="На улице Камзина прорвало трубу">
<meta property="og:description" content="Жители остались без воды.">
<meta property="article:published_time" content="2026-10-29 12:53:36">
</head><body><div class="textual-content">Коммунальщики обещают устранить аварию к вечеру.</div></body></html>
"""

LIST_HTML = """
<a href="/post/view/93885">одна</a><a href="https://pavon.kz/post/view/93885#c">дубль</a>
<a href="/post/view/93674">две</a><a href="/post/tags/жкх">тег</a><a href="https://other.kz/post/view/1">чужая</a>
"""


def test_parse_telegram_page_skips_media_without_text():
    posts, before = parse_channel_page(TG_HTML)
    assert [p["post"] for p in posts] == ["pavlodarnewskz/101", "pavlodarnewskz/103"]
    assert posts[0]["views"] == 1200 and "нет горячей воды" in posts[0]["text"]
    assert before == "101"


def test_parse_article_uses_meta_and_body_with_kz_timezone():
    art = parse_article(ARTICLE_HTML, ".textual-content")
    assert art["published_at"] == "2026-10-29T12:53:36+05:00"
    assert art["text"].startswith("На улице Камзина прорвало трубу.")
    assert "аварию" in art["text"]


def test_extract_links_dedups_and_filters():
    links = extract_links(LIST_HTML, "https://pavon.kz/", r"^https://pavon\.kz/post/view/\d+$")
    assert links == ["https://pavon.kz/post/view/93885", "https://pavon.kz/post/view/93674"]


def test_parse_helpers():
    assert parse_count("1.2K") == 1200 and parse_count("15") == 15 and parse_count(None) == 0
    assert parse_datetime("2026-10-28T08:41:46Z") == "2026-10-28T08:41:46+00:00"
    assert parse_datetime("мусор") is None


class Resp:
    def __init__(self, text):
        self.text, self.status_code, self.encoding = text, 200, "utf-8"

    def raise_for_status(self):
        pass


class Session:
    headers: dict = {}

    def __init__(self, pages):
        self.pages = pages

    def get(self, url, timeout=None):
        return Resp(self.pages.get(url, ""))


def test_run_source_collects_and_second_run_adds_no_copies():
    collector.ensure_sources()
    with db.tx() as conn:
        conn.execute("UPDATE sources SET config = ? WHERE id = 'tg_tou_edu'",
                     ('{"channel": "pavlodarnewskz", "pages": 1}',))
    session = Session({"https://t.me/s/pavlodarnewskz": TG_HTML})
    first = collector.run_source("tg_tou_edu", session=session)
    assert first["status"] == "ok" and first["added"] == 2
    second = collector.run_source("tg_tou_edu", session=session)
    assert second["added"] == 0 and second["duplicates"] == 2
    log = db.query("SELECT * FROM collection_log ORDER BY id")
    assert len(log) == 2 and log[0]["added"] == 2
    item = db.query_one("SELECT * FROM items WHERE external_id = 'pavlodarnewskz/101'")
    assert item["url"] == "https://t.me/pavlodarnewskz/101" and item["reactions"] == 12


def test_connector_error_is_logged_not_raised():
    collector.ensure_sources()

    class Broken:
        headers: dict = {}

        def get(self, url, timeout=None):
            raise ConnectionError("нет сети")

    result = collector.run_source("tg_tou_edu", session=Broken())
    assert result["status"] == "error" and "нет сети" in result["error"]
    assert db.query_one("SELECT last_status FROM sources WHERE id='tg_tou_edu'")["last_status"] == "error"


GNEWS = """<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
<item><title>В Павлодаре прорвало трубу на Кутузова - Павлодар онлайн</title>
<link>https://news.google.com/rss/articles/AAA</link><guid isPermaLink="false">AAA</guid>
<pubDate>Wed, 28 Oct 2026 12:32:26 GMT</pubDate>
<description>&lt;a href="x"&gt;В Павлодаре прорвало трубу на Кутузова&lt;/a&gt;</description>
<source url="https://pavon.kz">Павлодар онлайн</source></item>
<item><title>Без даты</title><link>https://x</link></item>
</channel></rss>"""


def test_google_news_feed_parsing_strips_outlet():
    from app.connectors.rss import RssConnector, google_news_url
    assert "q=%D0%9F%D0%B0%D0%B2%D0%BB%D0%BE%D0%B4%D0%B0%D1%80" in google_news_url("Павлодар")
    src = {"id": "g", "type": "rss", "name": "Google Новости", "url": "https://news.google.com/",
           "config": {"queries": ["Павлодар"]}}
    session = Session({google_news_url("Павлодар"): GNEWS})
    items = RssConnector(src, session=session).fetch()
    assert len(items) == 1
    assert items[0].text == "В Павлодаре прорвало трубу на Кутузова"
    assert items[0].published_at == "2026-10-28T12:32:26+00:00" and items[0].author == "Павлодар онлайн"


def test_social_sources_without_tokens_need_config(monkeypatch):
    for name in ("INSTAGRAM_ACCESS_TOKEN", "X_BEARER_TOKEN", "VK_SERVICE_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    collector.ensure_sources()
    for sid in ("instagram", "x_search", "vk"):
        r = collector.run_source(sid, session=Session({}))
        assert r["status"] == "needs_config" and r["error"]


def test_x_connector_with_token(monkeypatch):
    from app.connectors.social import XSearchConnector
    monkeypatch.setenv("X_BEARER_TOKEN", "t")

    class JsonResp(Resp):
        def json(self):
            return {"data": [{"id": "1", "text": "Нет света в Павлодаре", "created_at": "2026-10-29T10:00:00.000Z",
                              "public_metrics": {"like_count": 3, "reply_count": 1, "retweet_count": 0}}]}

    class S:
        headers: dict = {}

        def get(self, url, params=None, headers=None, timeout=None):
            assert headers["Authorization"] == "Bearer t"
            return JsonResp("")

    items = XSearchConnector({"id": "x", "type": "x", "name": "X", "url": "", "config": {}}, session=S()).fetch()
    assert items[0].reactions == 4 and items[0].url.endswith("/1")
