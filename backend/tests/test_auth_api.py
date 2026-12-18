from app.core.security import create_access_token
from app.db.session import get_session
from tests.conftest import make_settings


async def test_register_returns_the_user_without_password(client):
    response = await client.post(
        "/api/auth/register",
        json={"email": "Bob@Example.com", "password": "password123", "full_name": " Bob "},
    )
    assert response.status_code == 201
    body = response.json()
    assert body["email"] == "bob@example.com"  # normalised
    assert body["full_name"] == "Bob"
    assert body["skills"] == []
    assert "password" not in body
    assert "hashed_password" not in body


async def test_duplicate_email_is_rejected_case_insensitively(client, register):
    await register("bob@example.com")
    response = await client.post(
        "/api/auth/register", json={"email": "BOB@example.com", "password": "password123"}
    )
    assert response.status_code == 409


async def test_register_validation(client):
    for payload in (
        {"email": "not-an-email", "password": "password123"},
        {"email": "a@example.com", "password": "short"},
        {"email": "a@example.com", "password": "я" * 40},  # 80 bytes: over bcrypt's 72-byte limit
    ):
        response = await client.post("/api/auth/register", json=payload)
        assert response.status_code == 422, payload


async def test_login_wrong_password_and_unknown_user_look_the_same(client, register):
    await register("bob@example.com")
    wrong = await client.post(
        "/api/auth/login", data={"username": "bob@example.com", "password": "nope-nope"}
    )
    unknown = await client.post(
        "/api/auth/login", data={"username": "ghost@example.com", "password": "nope-nope"}
    )
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


async def test_login_is_case_insensitive_on_email(client, register):
    await register("bob@example.com")
    response = await client.post(
        "/api/auth/login", data={"username": "Bob@Example.com", "password": "password123"}
    )
    assert response.status_code == 200
    assert response.json()["token_type"] == "bearer"


async def test_me_requires_a_token(client):
    assert (await client.get("/api/auth/me")).status_code == 401
    bad = await client.get("/api/auth/me", headers={"Authorization": "Bearer garbage"})
    assert bad.status_code == 401


async def test_expired_token_is_rejected(client, register):
    await register("bob@example.com")
    secret = make_settings().secret_key
    token = create_access_token(1, secret, expires_minutes=-1)
    response = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


async def test_token_of_a_missing_user_is_rejected(client):
    token = create_access_token(999, make_settings().secret_key, expires_minutes=5)
    response = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


async def test_update_profile_cleans_the_skill_list(client, auth):
    response = await client.patch(
        "/api/auth/me",
        headers=auth,
        json={"full_name": "Alice A.", "skills": [" Python ", "python", "", "FastAPI", "x" * 60]},
    )
    assert response.status_code == 200
    assert response.json()["skills"] == ["Python", "FastAPI"]
    me = await client.get("/api/auth/me", headers=auth)
    assert me.json()["full_name"] == "Alice A."
    assert me.json()["skills"] == ["Python", "FastAPI"]


async def test_partial_profile_update_keeps_other_fields(client, auth):
    await client.patch("/api/auth/me", headers=auth, json={"skills": ["Python"]})
    response = await client.patch("/api/auth/me", headers=auth, json={"full_name": "New Name"})
    assert response.json()["skills"] == ["Python"]


async def test_health(client):
    response = await client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "cache": "memory"}


async def test_health_reports_a_database_outage(client, app):
    class DeadSession:
        async def execute(self, *args, **kwargs):
            raise ConnectionError("database is down")

    async def broken_session():
        yield DeadSession()

    app.dependency_overrides[get_session] = broken_session
    try:
        response = await client.get("/api/health")
    finally:
        app.dependency_overrides.clear()
    assert response.status_code == 503
