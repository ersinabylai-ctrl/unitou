"""ИИ-классификация обращений (ТЗ 3.2, 3.3).

Основной путь — Gemini (REST generateContent, JSON-ответ).
Запасной путь — правила по ключевым словам, чтобы система работала без ключа и
при сбое API. Каждый результат хранит, кто его получил: gemini или rules.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from dataclasses import asdict, dataclass, field
from typing import Any

import requests

from .config import settings
from .masking import mask_pii
from .taxonomy import (
    APPEAL_TYPES,
    DEPARTMENT_NAMES,
    DEPARTMENTS,
    effective as effective_taxonomy,
    NEGATIVE_WORDS,
    POSITIVE_WORDS,
    SARCASM_PATTERNS,
    SENTIMENTS,
    SPAM_MARKERS,
)

log = logging.getLogger("qalapulse.classifier")

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
KZ_LETTERS = set("әғқңөұүһіӘҒҚҢӨҰҮҺІ")


@dataclass
class Classification:
    department: str = "Прочее"
    topic: str = ""
    problem: str = ""
    appeal_type: str = "информация"
    sentiment: str = "neutral"
    sentiment_score: float = 0.0
    confidence: float = 0.0
    language: str = "RU"
    location: str | None = None
    object: str | None = None
    is_spam: bool = False
    is_relevant: bool = True
    explanation: str = ""
    classified_by: str = "rules"
    extra_departments: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def detect_language(text: str) -> str:
    return "KZ" if any(ch in KZ_LETTERS for ch in text) else "RU"


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text.lower().replace("ё", "е"))


def _keyword_hits(text: str, keyword: str) -> bool:
    """Ключ с пробелом: все части должны встретиться как начала слов."""
    parts = keyword.split()
    return all(re.search(r"(?<![а-яәғқңөұүһіa-z])" + re.escape(p), text) for p in parts)


_LOCATION = re.compile(
    r"((?:(?i:улиц[аеуы]|проспект[аеу]?|микрорайон[аеу]?|переул(?:ок|ке|ка)|бульвар[аеу]?|"
    r"набережн\w+|шоссе)\s+|(?i:ул|пр|мкр|пер)\.\s*)"
    r"[А-ЯЁ0-9][\w\-]+(?:\s+[А-ЯЁ][\w\-]+)?(?:,?\s+\d+[а-я]?\b)?)"
)
_LOCATION_KZ = re.compile(
    r"([А-ЯЁӘҒҚҢӨҰҮҺІ][\wәғқңөұүһі\-]+\s+(?:көшесі|даңғылы|шағын ауданы))"
)
_OBJECT = re.compile(
    r"((?:школ[аеыу]|гимнази[яи]|лице[йя]|детск(?:ий|ого) сад|садик|поликлиник[аеиу]|"
    r"больниц[аеыу]|остановк[аеиу]|дом|мектеп|емхана|балабақша)\s*№\s*\d+)",
    re.IGNORECASE,
)


# Места кампуса: «общежитие № 3», «в 5 корпусе», «главный корпус», «№2 жатақхана».
# Названия мест — как на tou.edu.kz: учебный корпус А (Ломова, 64), кампусы № 1–3 (общежития).
_CAMPUS = [
    (re.compile(r"(?i)(?:кампус|общежити|общаг)\w*\s*№\s*(\d+)|(?<!\d)(\d+)[-\s]*(?:м|е|ом|ое|й|ой)?\s+(?:кампус|общежити|общаг)\w*"
                r"|№\s*(\d+)\s*(?:жатақхана|кампус)"), "Кампус № {}"),
    (re.compile(r"(?i)корпус\w*\s+[«\"]?А\b|\bА\s*корпус|главн\w*\s+корпус\w*|бас\s+ғимарат|ломова,?\s*64(?!/)"), "Корпус А"),
    (re.compile(r"(?i)(?:чокина|шокина|шөкин)\w*,?\s*139|инженерн\w*\s+корпус"), "Корпус на Чокина, 139"),
    (re.compile(r"(?i)корпус\w*\s*№\s*(\d+)|(?<!\d)(\d+)[-\s]*(?:м|й|ом|ой)?\s+корпус\w*|№\s*(\d+)\s*ғимарат"), "Корпус № {}"),
    (re.compile(r"(?i)библиотек\w*|кітапхана\w*"), "Библиотека"),
    (re.compile(r"(?i)спорткомплекс\w*|спортзал\w*|спортивн\w+ зал\w*"), "Спорткомплекс"),
    (re.compile(r"(?i)столов\w*|асхана\w*"), "Столовая"),
]
_ROOM = re.compile(r"(?i)((?:аудитори[яиюей]|кабинет[еау]?|каб\.|ауд\.)\s*№?\s*[АA]?\d?-?\d{2,3}[а-яА-Я]?|\b[АA]\d?-\d{3}[а-яА-Я]?\b)")


def campus_place(text: str) -> str | None:
    for rx, tpl in _CAMPUS:
        m = rx.search(text)
        if m:
            nums = [g for g in m.groups() if g] if m.groups() else []
            return tpl.format(nums[0]) if "{}" in tpl and nums else tpl.replace(" № {}", "")
    return None


def extract_entities(text: str) -> tuple[str | None, str | None]:
    loc = _LOCATION.search(text) or _LOCATION_KZ.search(text)
    obj = _OBJECT.search(text) or _ROOM.search(text)
    location = campus_place(text) or (loc.group(1).strip(" ,.") if loc else None)
    obj_value = obj.group(1).strip(" ,.") if obj else None
    return location, obj_value


def classify_rules(text: str) -> Classification:
    """Детерминированный запасной классификатор: ключевые слова + словарь тональности."""
    t = _norm(text)
    scores: dict[str, list[str]] = {}
    for name, spec in effective_taxonomy().items():
        hits = [k for k in spec["keywords"] if _keyword_hits(t, k)]
        if hits:
            scores[name] = hits
    ranked = sorted(scores.items(), key=lambda kv: len(kv[1]), reverse=True)
    if ranked:
        department, hits = ranked[0]
        extra = [d for d, _ in ranked[1:3]]
        top, second = len(hits), (len(ranked[1][1]) if len(ranked) > 1 else 0)
        confidence = min(0.85, 0.5 + 0.1 * top - 0.08 * second)
        confidence = max(confidence, 0.35)
    else:
        department, hits, extra, confidence = "Прочее", [], [], 0.3

    # Слова тональности — только с начала слова: «лас» не должно находиться в «области».
    neg = sum(1 for w in NEGATIVE_WORDS if _keyword_hits(t, w.strip()))
    pos = sum(1 for w in POSITIVE_WORDS if _keyword_hits(t, w.strip()))
    if any(p in t for p in SARCASM_PATTERNS):
        neg, pos = neg + 2, 0  # «ну спасибо, что опять без воды» — это жалоба
    if "?" in text and neg == 1 and not pos and t.startswith(("подскажите", "как ", "где ", "когда откро")):
        neg = 0  # нейтральный вопрос со случайным словом-маркером
    if pos > neg:
        sentiment, score = "positive", min(1.0, 0.4 + 0.2 * (pos - neg))
    elif neg > pos:
        sentiment, score = "negative", -min(1.0, 0.4 + 0.15 * (neg - pos))
    else:
        sentiment, score = "neutral", 0.0

    if pos > neg and pos:
        appeal = "благодарность"
    elif "?" in text or re.search(r"\b(когда|почему|как|подскажите|қашан|неге)\b", t):
        appeal = "вопрос"
    elif re.search(r"предлага|предложен|давайте|было бы хорошо|ұсын", t):
        appeal = "предложение"
    elif sentiment == "negative":
        appeal = "жалоба"
    else:
        appeal = "информация"

    spam = any(m in t for m in SPAM_MARKERS) or len(re.findall(r"https?://", t)) > 2
    location, obj = extract_entities(text)
    topic = DEPARTMENTS[department]["topics"][0] if department in DEPARTMENTS else ""
    problem = hits[0] if hits else "прочее"
    reason = (
        f"В тексте есть слова, которые относятся к теме «{department}»."
        if hits
        else "Тему по тексту определить не удалось — нужна проверка сотрудником."
    )
    tone = {"negative": "недовольство или жалоба", "positive": "благодарность или одобрение",
            "neutral": "нейтральный тон"}[sentiment]
    return Classification(
        department=department,
        topic=topic,
        problem=problem,
        appeal_type=appeal,
        sentiment=sentiment,
        sentiment_score=round(score, 2),
        confidence=round(confidence, 2),
        language=detect_language(text),
        location=location,
        object=obj,
        is_spam=spam,
        is_relevant=not spam,
        explanation=f"{reason} Тон: {tone}. Определено автоматически по словам, без ИИ.",
        classified_by="rules",
        extra_departments=extra,
    )


RESPONSE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "department": {"type": "string", "enum": DEPARTMENT_NAMES},
        "extra_departments": {"type": "array", "items": {"type": "string", "enum": DEPARTMENT_NAMES}},
        "topic": {"type": "string"},
        "problem": {"type": "string"},
        "appeal_type": {"type": "string", "enum": list(APPEAL_TYPES)},
        "sentiment": {"type": "string", "enum": list(SENTIMENTS)},
        "sentiment_score": {"type": "number"},
        "confidence": {"type": "number"},
        "language": {"type": "string", "enum": ["RU", "KZ"]},
        "location": {"type": "string"},
        "object": {"type": "string"},
        "is_spam": {"type": "boolean"},
        "is_relevant": {"type": "boolean"},
        "explanation": {"type": "string"},
    },
    "required": [
        "department", "topic", "problem", "appeal_type", "sentiment",
        "sentiment_score", "confidence", "language", "is_spam", "is_relevant", "explanation",
    ],
}


def _system_prompt(examples: list[dict[str, str]]) -> str:
    deps = "\n".join(
        f"- {name}: {', '.join(spec['topics'])}" for name, spec in effective_taxonomy().items()
    )
    lines = [
        "Ты — аналитик Торайгыров университета (Павлодар). Разбираешь сообщения и обращения студентов, "
        "преподавателей и абитуриентов на русском и казахском языках (возможны смешанный язык, сленг, сарказм, эмодзи).",
        "Определи для сообщения:",
        "department — одна служба университета из списка ниже; extra_departments — дополнительные, если тема смешанная;",
        deps,
        "topic — тема из списка службы или своя краткая (2–4 слова, по-русски);",
        "problem — короткое название проблемы для группировки, по-русски, 2–5 слов, без номера корпуса "
        "(например «нет горячей воды», «не работает Wi-Fi», «перенос экзамена»);",
        "appeal_type — жалоба, вопрос, предложение, благодарность или информация;",
        "sentiment — negative, neutral или positive; sentiment_score — число от -1 до 1 "
        "(сарказм вроде «спасибо, что опять без интернета» — это negative);",
        "confidence — твоя уверенность в выборе службы от 0 до 1; ставь ниже 0.6, если сомневаешься;",
        "language — RU или KZ (KZ, если текст в основном на казахском);",
        "location — место: «Корпус А» (главный, Ломова 64), «Корпус на Чокина, 139», «Кампус № 1», «Кампус № 2», "
        "«Кампус № 3» (общежития называются кампусами), «Библиотека», «Столовая»; если не указано — пустая строка;",
        "object — конкретный объект (аудитория, кабинет, столовая, лифт), иначе пустая строка;",
        "is_spam — реклама, розыгрыши, спам; is_relevant — true, только если сообщение касается "
        "жизни университета: учёбы, сервисов, общежитий, кампуса, студенческих мероприятий, работы служб. "
        "Новости без связи с университетом и его студентами — is_relevant = false;",
        "explanation — 1–2 предложения по-русски: почему такая служба и тональность.",
        "Персональные данные уже заменены метками вроде [ФИО], [телефон]; не пытайся их восстановить.",
        "Отвечай только JSON по схеме.",
    ]
    if examples:
        lines.append("Примеры исправлений, которые сделали сотрудники (учитывай их):")
        for ex in examples[:8]:
            lines.append(f"Текст: «{ex['text'][:300]}» → {ex['field']} = {ex['value']}")
    return "\n".join(lines)


def _extract_json(text: str) -> dict[str, Any]:
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?|```$", "", text, flags=re.MULTILINE).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, re.DOTALL)
        if not match:
            raise
        return json.loads(match.group(0))


_rate_lock = threading.Lock()
_last_call = [0.0]


def _throttle() -> None:
    """Не чаще одного запроса в GEMINI_MIN_INTERVAL секунд (лимит бесплатного тарифа)."""
    with _rate_lock:
        wait = _last_call[0] + settings.gemini_min_interval - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        _last_call[0] = time.monotonic()


_blocked_until: dict[str, float] = {}
# Состояние ключей для страницы «Источники данных»: номер ключа → "invalid" (Google не принял ключ).
_key_errors: dict[int, str] = {}
# Когда ключ последний раз успешно ответил (номер ключа → время).
_key_last_ok: dict[int, float] = {}
_last_model = threading.local()
_DAILY_RE = re.compile(r"PerDay|per day", re.IGNORECASE)
_RETRY_RE = re.compile(r"retry in (?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?", re.IGNORECASE)


def _retry_seconds(text: str) -> float:
    m = _RETRY_RE.search(text or "")
    if not m or not any(m.groups()):
        return 3600.0
    h, mi, se = (float(g) if g else 0.0 for g in m.groups())
    return h * 3600 + mi * 60 + se


def _slot(key_index: int, model: str) -> str:
    return model if key_index == 0 else f"{key_index}|{model}"


def model_chain(key_index: int = 0) -> list[str]:
    """Модели по порядку; модель с исчерпанной суточной квотой пропускается до сброса."""
    now = time.time()
    return [m for m in settings.gemini_models if _blocked_until.get(_slot(key_index, m), 0) <= now]


def last_model() -> str:
    return getattr(_last_model, "name", settings.gemini_model)


def call_gemini(
    prompt: str,
    system: str,
    *,
    schema: dict[str, Any] | None = None,
    session: Any = None,
) -> str:
    """Низкоуровневый вызов Gemini. Возвращает текст первого кандидата.

    При исчерпании суточной квоты бесплатного тарифа модель временно отключается
    и запрос уходит следующей модели из GEMINI_MODELS, а затем — следующему ключу.
    """
    http = session or requests
    last_error: Exception | None = None
    for key_index, api_key in enumerate(settings.gemini_keys):
        for model in model_chain(key_index):
            body: dict[str, Any] = {
                "systemInstruction": {"parts": [{"text": system}]},
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {"temperature": 0},
            }
            if schema is not None:
                body["generationConfig"]["responseMimeType"] = "application/json"
                body["generationConfig"]["responseJsonSchema"] = schema
            for attempt in range(3):
                try:
                    _throttle()
                    resp = http.post(
                        GEMINI_URL.format(model=model),
                        headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
                        json=body,
                        timeout=settings.gemini_timeout,
                    )
                    if resp.status_code == 400 and schema is not None and "responseJsonSchema" in body["generationConfig"]:
                        # Старые модели не знают responseJsonSchema — повторяем только с JSON MIME.
                        body["generationConfig"].pop("responseJsonSchema", None)
                        continue
                    if resp.status_code in (401, 403, 404):
                        last_error = RuntimeError(f"{model}: HTTP {resp.status_code}")
                        if resp.status_code in (401, 403):
                            _key_errors[key_index] = "invalid"
                        _blocked_until[_slot(key_index, model)] = time.time() + 3600
                        break
                    if resp.status_code == 429:
                        text = getattr(resp, "text", "") or ""
                        last_error = RuntimeError(f"{model}: квота исчерпана")
                        if _DAILY_RE.search(text):
                            _blocked_until[_slot(key_index, model)] = time.time() + min(_retry_seconds(text), 24 * 3600)
                            log.warning("Суточная квота %s исчерпана, переключаемся на следующую модель", model)
                            break
                        time.sleep(min(60.0, max(_retry_seconds(text) if "retry in" in text else 0, 5.0 * (2 ** attempt))))
                        continue
                    if resp.status_code in (500, 502, 503, 504):
                        last_error = RuntimeError(f"{model}: HTTP {resp.status_code}")
                        time.sleep(3.0 * (attempt + 1))
                        continue
                    resp.raise_for_status()
                    data = resp.json()
                    parts = data["candidates"][0]["content"]["parts"]
                    _last_model.name = model
                    _key_errors.pop(key_index, None)
                    _key_last_ok[key_index] = time.time()
                    return "".join(p.get("text", "") for p in parts)
                except Exception as exc:  # сеть, формат
                    last_error = exc
                    time.sleep(1.0)
    raise RuntimeError(f"Gemini недоступен: {last_error or 'все модели на лимите'}")


def _clamp(value: Any, lo: float, hi: float, default: float) -> float:
    try:
        return max(lo, min(hi, float(value)))
    except (TypeError, ValueError):
        return default


def parse_llm_result(raw: dict[str, Any], text: str) -> Classification:
    fallback = classify_rules(text)
    department = raw.get("department")
    confidence = _clamp(raw.get("confidence"), 0, 1, 0.5)
    if department not in DEPARTMENT_NAMES:
        department, confidence = fallback.department, min(confidence, 0.5)
    sentiment = raw.get("sentiment") if raw.get("sentiment") in SENTIMENTS else fallback.sentiment
    score = _clamp(raw.get("sentiment_score"), -1, 1, fallback.sentiment_score)
    if sentiment == "negative" and score > 0:
        score = -score
    if sentiment == "positive" and score < 0:
        score = -score
    appeal = raw.get("appeal_type") if raw.get("appeal_type") in APPEAL_TYPES else fallback.appeal_type
    language = raw.get("language") if raw.get("language") in ("RU", "KZ") else detect_language(text)
    location = (raw.get("location") or "").strip() or fallback.location
    obj = (raw.get("object") or "").strip() or fallback.object
    extra = [d for d in raw.get("extra_departments") or [] if d in DEPARTMENT_NAMES and d != department]
    return Classification(
        department=department,
        topic=str(raw.get("topic") or fallback.topic)[:80],
        problem=str(raw.get("problem") or fallback.problem)[:80].lower(),
        appeal_type=appeal,
        sentiment=sentiment,
        sentiment_score=round(score, 2),
        confidence=round(confidence, 2),
        language=language,
        location=location,
        object=obj,
        is_spam=bool(raw.get("is_spam", False)),
        is_relevant=bool(raw.get("is_relevant", True)),
        explanation=str(raw.get("explanation") or "")[:600] or "Модель не дала обоснования.",
        classified_by=f"gemini:{last_model()}",
        extra_departments=extra[:2],
    )


def classify(
    text: str,
    *,
    examples: list[dict[str, str]] | None = None,
    session: Any = None,
) -> Classification:
    """Классифицировать текст. Персональные данные маскируются до отправки в LLM."""
    if not settings.llm_enabled:
        return classify_rules(text)
    masked = mask_pii(text, strict=True)
    try:
        raw_text = call_gemini(
            f"Сообщение:\n{masked[:4000]}",
            _system_prompt(examples or []),
            schema=RESPONSE_SCHEMA,
            session=session,
        )
        return parse_llm_result(_extract_json(raw_text), text)
    except Exception as exc:
        log.warning("LLM-классификация не удалась, используем правила: %s", exc)
        result = classify_rules(text)
        result.explanation += " ИИ был временно недоступен — запись будет переразмечена."
        return result


def key_states() -> list[dict[str, Any]]:
    """Состояние каждого ключа: работает, на паузе (кончилась квота) или не принят Google."""
    now = time.time()
    models = settings.gemini_models
    out: list[dict[str, Any]] = []
    for i, key in enumerate(settings.gemini_keys):
        paused = [(m, _blocked_until.get(_slot(i, m), 0)) for m in models]
        paused = [(m, t) for m, t in paused if t > now]
        if _key_errors.get(i) == "invalid":
            state = "invalid"
        elif models and len(paused) == len(models):
            state = "quota"
        elif paused:
            state = "partial"
        else:
            state = "ok"
        out.append({
            "hint": "…" + key[-4:],
            "state": state,
            "paused_models": [m for m, _ in paused],
            "until": max((t for _, t in paused), default=None),
            "last_ok": _key_last_ok.get(i),
        })
    return out
