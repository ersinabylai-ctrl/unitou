"""Студенческий портал: посты, голоса, ответы служб, бот."""

import pytest
from starlette.testclient import TestClient

from app import portal, seed
from app.api import create_app


@pytest.fixture()
def client():
    app = create_app(start_background=False)
    seed.seed()
    return TestClient(app)

S1 = {"X-Student-Id": "student-one-0001"}
S2 = {"X-Student-Id": "student-two-0002"}


def login(client, username):
    r = client.post("/api/auth/login", json={"username": username, "password": username})
    return {"Authorization": "Bearer " + r.json()["token"]}


def test_post_is_masked_classified_and_in_staff_feed(client):
    r = client.post("/api/portal/posts", json={"kind": "issue", "text": "В кампусе № 2 нет горячей воды, мой номер 87011234567"}, headers=S1)
    assert r.status_code == 201
    post = r.json()
    assert "[телефон]" in post["text"] and post["department"] == "Общежития" and post["location"] == "Кампус № 2"
    assert post["mine"] and not post["voted"]
    item = client.get(f"/api/items/{post['item_id']}", headers=login(client, "analyst")).json()
    assert item["source_name"] == "Студенческий портал" and item["appeal_type"] == "жалоба"


def test_votes_toggle_and_raise_reach(client):
    pid = client.post("/api/portal/posts", json={"kind": "idea", "text": "Предлагаю поставить кулеры с водой на каждом этаже корпуса А"}, headers=S1).json()["id"]
    assert client.post(f"/api/portal/posts/{pid}/vote", headers=S1).json()["votes"] == 1
    assert client.post(f"/api/portal/posts/{pid}/vote", headers=S2).json()["votes"] == 2
    again = client.post(f"/api/portal/posts/{pid}/vote", headers=S2).json()
    assert again["votes"] == 1 and not again["voted"]
    assert client.post(f"/api/portal/posts/{pid}/vote").status_code == 400  # без идентификатора


def test_reply_requires_staff_and_own_department(client):
    pid = client.post("/api/portal/posts", json={"kind": "issue", "text": "В кампусе № 3 в прачечной сломалась машина, очередь до ночи"}, headers=S1).json()["id"]
    assert client.post(f"/api/portal/posts/{pid}/reply", json={"reply": "Ок"}).status_code == 401
    assert client.post(f"/api/portal/posts/{pid}/reply", json={"reply": "Ок"}, headers=login(client, "viewer")).status_code == 403
    r = client.post(f"/api/portal/posts/{pid}/reply", json={"reply": "Мастер придёт завтра", "status": "Решено"}, headers=login(client, "dorm")).json()
    assert r["reply"] == "Мастер придёт завтра" and r["status"] == "Решено" and r["replied_by"] == "Служба «Общежития»"
    done = client.get("/api/portal/posts?status=done", headers=S2).json()["posts"]
    assert any(p["id"] == pid for p in done)
    other = client.post("/api/portal/posts", json={"kind": "issue", "text": "В столовой нет мест на большой перемене, едим стоя"}, headers=S2).json()["id"]
    assert client.post(f"/api/portal/posts/{other}/reply", json={"reply": "x"}, headers=login(client, "dorm")).status_code == 403


def test_validation_spam_and_rate_limit(client):
    assert client.post("/api/portal/posts", json={"kind": "x", "text": "Нормальный длинный текст"}, headers=S1).status_code == 400
    assert client.post("/api/portal/posts", json={"kind": "issue", "text": "коротко"}, headers=S1).status_code == 400
    assert client.post("/api/portal/posts", json={"kind": "idea", "text": "Промокод на скидку 50%! Подпишись и выиграй"}, headers=S1).status_code == 400
    h = {"X-Student-Id": "student-flood-0003"}
    codes = [client.post("/api/portal/posts", json={"kind": "question", "text": f"Вопрос номер {i} про расписание экзаменов группы"}, headers=h).status_code for i in range(portal.POSTS_PER_HOUR + 1)]
    assert codes[-1] == 429 and codes[0] == 201


def test_bot_answers_from_knowledge_base(client):
    a = client.post("/api/portal/ask", json={"question": "Где найти психолога?"}).json()
    assert a["known"] and "А-119" in a["answer"] and not a["suggest_post"]
    b = client.post("/api/portal/ask", json={"question": "Сколько стоит билет в кино?"}).json()
    assert not b["known"] and b["suggest_post"]


def test_stats(client):
    s = client.get("/api/portal/stats").json()
    assert s["posts"] >= 1 and "themes" in s


def test_teacher_role_scope_and_replies(client):
    t = login(client, "teacher")
    me = client.get("/api/me", headers=t).json()
    assert me["role"] == "teacher" and me["department"] == "Учебный процесс"
    items = client.get("/api/items?days=0&page_size=200", headers=t).json()["items"]
    assert items and all(i["department"] == "Учебный процесс" and not i["is_direct"] for i in items)
    assert client.patch(f"/api/items/{items[0]['id']}", json={"status": "Решено"}, headers=t).status_code == 403
    study = client.post("/api/portal/posts", json={"kind": "question", "text": "Когда пересдача экзамена по высшей математике?"}, headers=S1).json()
    assert study["department"] == "Учебный процесс"
    r = client.post(f"/api/portal/posts/{study['id']}/reply", json={"reply": "Пересдача 12 ноября, ауд. 301"}, headers=t).json()
    assert r["replied_by"] == "Преподаватель" and r["status"] == study["status"]
    dorm = client.post("/api/portal/posts", json={"kind": "issue", "text": "В кампусе № 1 холодно в комнатах по ночам"}, headers=S1).json()
    assert client.post(f"/api/portal/posts/{dorm['id']}/reply", json={"reply": "x"}, headers=t).status_code == 403


def test_teacher_post_is_marked(client):
    t = login(client, "teacher")
    p = client.post("/api/portal/posts", json={"kind": "issue", "text": "В аудитории 214 корпуса А не работает проектор"}, headers=t).json()
    assert p["author_role"] == "teacher"
    s = client.get("/api/portal/stats?department=Учебный процесс").json()
    assert "problems" in s
