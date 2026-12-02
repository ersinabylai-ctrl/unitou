import json
from datetime import datetime, timedelta, timezone

from app import clustering, db, pipeline, priority
from app.classifier import classify, classify_rules, detect_language, parse_llm_result
from app.config import settings
from app.masking import mask_pii, pseudonymize

NOW = datetime(2026, 10, 29, 12, 0, tzinfo=timezone.utc)


def iso(hours_ago: float) -> str:
    return (NOW - timedelta(hours=hours_ago)).isoformat(timespec="seconds")


def raw(text, hours_ago=1.0, **kw):
    base = dict(source_id="t", source_type="telegram", source_name="Telegram · тест",
                text=text, published_at=iso(hours_ago))
    base.update(kw)
    return pipeline.RawItem(**base)


# ---------- маскирование ----------

def test_mask_pii_covers_iin_phone_email_fio():
    text = ("Я Иванова Мария Петровна, ИИН 900101400123, тел. +7 701 123 45 67, "
            "почта a.b@mail.kz, кв. 15")
    masked = mask_pii(text, strict=True)
    for secret in ("900101400123", "701 123 45 67", "a.b@mail.kz", "Иванова Мария Петровна", "15"):
        assert secret not in masked
    assert "[ИИН]" in masked and "[телефон]" in masked and "[ФИО]" in masked


def test_direct_masks_names_without_patronymic():
    m = mask_pii("Вчера пробил колесо. Сейтказы Нурлан, 8 777 000 11 22. Меня зовут Айгерим Сапарова", strict=True)
    assert "Сейтказы" not in m and "Айгерим" not in m


def test_mask_keeps_street_in_public_mode():
    assert "улица Ломова" in mask_pii("Нет тепла, улица Ломова, дом 5")


def test_pseudonymize_is_stable_and_not_reversible():
    assert pseudonymize("user42") == pseudonymize("user42")
    assert "user42" not in pseudonymize("user42")
    assert pseudonymize(None) is None


# ---------- классификация ----------

def test_rules_classifier_ru_and_kz():
    ru = classify_rules("Третий день в общежитии № 3 нет горячей воды и холодные батареи!")
    assert ru.department == "Общежития" and ru.sentiment == "negative" and ru.language == "RU"
    assert ru.location == "Кампус № 3"
    kz = classify_rules("Университет асханасында тамақ нашар, жей алмаймыз")
    assert kz.department == "Питание" and kz.language == "KZ"
    thanks = classify_rules("Спасибо за новый читальный зал, очень красиво!")
    assert thanks.sentiment == "positive" and thanks.appeal_type == "благодарность"


def test_rules_mark_unknown_for_review():
    r = classify_rules("Подскажите, пожалуйста")
    assert r.department == "Прочее" and r.confidence < settings.review_threshold


def test_rules_detect_spam():
    assert classify_rules("Промокод на скидку 50%! Подпишись и выиграй").is_spam


def test_language_detection():
    assert detect_language("Жылу жоқ, үйде суық") == "KZ"
    assert detect_language("Нет тепла") == "RU"


def test_llm_result_is_validated():
    r = parse_llm_result({"department": "Марс", "sentiment": "negative", "sentiment_score": 0.7,
                          "confidence": 0.9, "explanation": "x"}, "Нет воды в общежитии")
    assert r.department == "Общежития"  # неизвестное подразделение → правила, уверенность снижена
    assert r.confidence <= 0.5
    assert r.sentiment_score < 0  # знак согласован с меткой


class FakeResp:
    def __init__(self, status, payload):
        self.status_code, self._payload = status, payload

    def json(self):
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class FakeSession:
    def __init__(self, responses):
        self.responses, self.calls = list(responses), []

    def post(self, url, headers=None, json=None, timeout=None):
        self.calls.append({"url": url, "headers": headers, "json": json})
        return self.responses.pop(0)


def gemini_payload(obj):
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(obj, ensure_ascii=False)}]}}]}


def test_gemini_classification_masks_pii_and_parses(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    session = FakeSession([FakeResp(200, gemini_payload({
        "department": "Общежития", "topic": "отопление", "problem": "нет отопления", "appeal_type": "жалоба",
        "sentiment": "negative", "sentiment_score": -0.8, "confidence": 0.92, "language": "RU",
        "location": "улица Ломова", "object": "", "is_spam": False, "is_relevant": True,
        "explanation": "Отопление — общежития."}))])
    r = classify("Иванов Иван Иванович, ИИН 900101400123: нет отопления на улице Ломова", session=session)
    assert r.classified_by.startswith("gemini:") and r.department == "Общежития" and r.confidence == 0.92
    sent = json.dumps(session.calls[0]["json"], ensure_ascii=False)
    assert "900101400123" not in sent and "Иванов Иван Иванович" not in sent
    assert session.calls[0]["headers"]["x-goog-api-key"] == "test-key"
    assert "generateContent" in session.calls[0]["url"]


def test_gemini_failure_falls_back_to_rules(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    monkeypatch.setattr("app.classifier.time.sleep", lambda s: None)
    session = FakeSession([FakeResp(503, {}), FakeResp(503, {})])
    r = classify("Яма на дороге у остановки", session=session)
    assert r.classified_by == "rules" and "временно недоступен" in r.explanation


def test_gemini_retries_without_json_schema_on_400(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    ok = gemini_payload({"department": "Питание", "topic": "воздух", "problem": "запах",
                         "appeal_type": "жалоба", "sentiment": "negative", "sentiment_score": -0.5,
                         "confidence": 0.8, "language": "RU", "is_spam": False, "is_relevant": True,
                         "explanation": "Запах — экология."})
    session = FakeSession([FakeResp(400, {}), FakeResp(200, ok)])
    r = classify("Сильный запах гари в воздухе", session=session)
    assert r.department == "Питание"
    assert "responseJsonSchema" not in session.calls[1]["json"]["generationConfig"]


# ---------- конвейер ----------

def test_ingest_dedup_and_repost():
    a = pipeline.ingest(raw("Нет отопления в доме на улице Ломова уже третий день, холодно", external_id="1"))
    assert a.status == "added"
    assert pipeline.ingest(raw("другой текст", external_id="1")).status == "duplicate"
    repost = raw("Нет отопления в доме на улице Ломова уже третий день, холодно",
                 source_id="other", source_name="Другой", external_id="77")
    assert pipeline.ingest(repost).status == "duplicate"


def test_ingest_rejects_spam_and_invalid():
    assert pipeline.ingest(raw("Промокод! Скидка 70%, подпишись")).status == "spam"
    assert pipeline.ingest(raw("ok?", published_at="вчера")).status == "invalid"


def test_similar_items_join_one_cluster_different_places_do_not():
    ids = [pipeline.ingest(raw(t, h, external_id=str(n))).item_id for n, (t, h) in enumerate([
        ("Нет отопления, холодные батареи на улице Ломова", 2),
        ("Опять холодные батареи, отопления нет, улица Ломова", 3),
        ("Холодные батареи и нет отопления на улице Кутузова", 4),
    ])]
    rows = {r["id"]: r for r in db.query("SELECT id, cluster_id FROM items")}
    assert rows[ids[0]]["cluster_id"] == rows[ids[1]]["cluster_id"]
    assert rows[ids[2]]["cluster_id"] != rows[ids[0]]["cluster_id"]


def test_direct_items_are_strictly_masked():
    res = pipeline.ingest(raw("Мой ИИН 900101400123, кв. 7, нет воды", is_direct=True, external_id="d1"))
    row = db.query_one("SELECT * FROM items WHERE id = ?", (res.item_id,))
    assert row["is_direct"] == 1 and row["source_type"] == "direct"
    assert "900101400123" not in row["text_masked"] and "кв. 7" not in row["text_masked"]


# ---------- приоритет ----------

def test_priority_rises_with_urgency_volume_and_growth():
    single = priority.compute([{"text": "Предлагаю поставить скамейку", "sentiment": "neutral",
                                "sentiment_score": 0, "published_at": iso(100), "status": "Новое"}], now=NOW)
    assert single.level == "low"
    urgent = [{"text": "Нет отопления, дети мёрзнут", "sentiment": "negative", "sentiment_score": -0.9,
               "published_at": iso(h), "status": "Новое", "reactions": 30} for h in (1, 2, 5, 8, 30)]
    result = priority.compute(urgent, now=NOW)
    assert result.level == "high"
    assert result.reasons[0].startswith("срочно") and any("за сутки" in r for r in result.reasons)


def test_location_key_normalizes_forms():
    assert clustering.location_key("ул. Ломова, 12") == clustering.location_key("улица Ломова")


def test_gemini_429_is_retried(monkeypatch):
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    monkeypatch.setattr(settings, "gemini_min_interval", 0)
    monkeypatch.setattr("app.classifier.time.sleep", lambda s: None)
    ok = gemini_payload({"department": "Общежития", "topic": "вода", "problem": "нет воды", "appeal_type": "жалоба",
                         "sentiment": "negative", "sentiment_score": -0.7, "confidence": 0.9, "language": "RU",
                         "is_spam": False, "is_relevant": True, "explanation": "Вода — общежития."})
    session = FakeSession([FakeResp(429, {}), FakeResp(429, {}), FakeResp(200, ok)])
    assert classify("Нет воды", session=session).classified_by.startswith("gemini")


def test_reclassify_pending_updates_rules_items(monkeypatch):
    res = pipeline.ingest(raw("Новость о реформе госуправления в стране", external_id="n1"))
    assert db.query_one("SELECT classified_by FROM items WHERE id=?", (res.item_id,))["classified_by"] == "rules"
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    from app.classifier import Classification
    fake = lambda text, examples=None: Classification(department="Прочее", sentiment="neutral", confidence=0.9,
                                                      is_relevant=False, classified_by="gemini:test", explanation="не про университет")
    assert pipeline.reclassify_pending(classifier=fake) == 1
    row = db.query_one("SELECT * FROM items WHERE id=?", (res.item_id,))
    assert row["is_relevant"] == 0 and row["cluster_id"] is None and row["classified_by"] == "gemini:test"


class QuotaResp(FakeResp):
    text = ('{"error": {"code": 429, "message": "Quota exceeded ... GenerateRequestsPerDayPerProjectPerModel-FreeTier'
            ' Please retry in 21h36m41s."}}')


def test_daily_quota_switches_to_next_model(monkeypatch):
    from app import classifier
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    monkeypatch.setattr(settings, "gemini_min_interval", 0)
    monkeypatch.setenv("GEMINI_MODELS", "model-a,model-b")
    monkeypatch.setattr(classifier, "_blocked_until", {})
    monkeypatch.setattr("app.classifier.time.sleep", lambda s: None)
    ok = gemini_payload({"department": "Общежития", "topic": "вода", "problem": "нет воды", "appeal_type": "жалоба",
                         "sentiment": "negative", "sentiment_score": -0.7, "confidence": 0.9, "language": "RU",
                         "is_spam": False, "is_relevant": True, "explanation": "Вода — общежития."})
    session = FakeSession([QuotaResp(429, {}), FakeResp(200, ok)])
    r = classify("Нет воды", session=session)
    assert r.classified_by == "gemini:model-b"
    assert "model-a" in session.calls[0]["url"] and "model-b" in session.calls[1]["url"]
    assert classifier.model_chain() == ["model-b"]  # model-a отключена до сброса квоты
