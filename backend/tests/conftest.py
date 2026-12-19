import os
from collections.abc import Awaitable, Callable

import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI

from app.core.config import Settings
from app.db.base import Base
from app.main import create_app
from app.schemas.analysis import SkillExtraction
from app.services.analysis import AnalysisService


def make_settings(**overrides) -> Settings:
    values = {
        "environment": "test",
        # Set TEST_DATABASE_URL to run the whole suite against PostgreSQL (done in CI).
        "database_url": os.getenv("TEST_DATABASE_URL", "sqlite+aiosqlite:///:memory:"),
        "auto_create_tables": True,
        "redis_url": None,
        "secret_key": "test-secret-key-that-is-long-enough-0123456789",
        "bcrypt_rounds": 4,  # keep password hashing fast in tests
        "anthropic_api_key": None,
        "ai_rate_limit_per_minute": 100,
        **overrides,
    }
    return Settings(_env_file=None, **values)


class FakeExtractor:
    """Stands in for the LLM: returns a fixed extraction and counts calls."""

    name = "fake"

    def __init__(self, result: SkillExtraction | None = None, error: Exception | None = None):
        self.calls = 0
        self.kinds: list[str] = []
        self.error = error
        self.result = result or SkillExtraction(
            required_skills=["Python", "FastAPI", "PostgreSQL"],
            nice_to_have_skills=["Redis"],
            seniority="junior",
            min_years_experience=1,
            summary="Fake summary",
            provider="fake",
        )

    async def extract(self, text: str, kind: str = "vacancy") -> SkillExtraction:
        self.calls += 1
        self.kinds.append(kind)
        if self.error:
            raise self.error
        return self.result


@pytest_asyncio.fixture
async def app() -> FastAPI:
    application = create_app(make_settings())
    async with application.router.lifespan_context(application):
        yield application
        async with application.state.engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)


@pytest_asyncio.fixture
async def client(app: FastAPI) -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http:
        yield http


@pytest.fixture
def register(client: httpx.AsyncClient) -> Callable[..., Awaitable[dict[str, str]]]:
    """Register a user, log in and return the Authorization header."""

    async def _register(email: str = "alice@example.com", password: str = "password123"):
        response = await client.post(
            "/api/auth/register", json={"email": email, "password": password, "full_name": "Test"}
        )
        assert response.status_code == 201, response.text
        login = await client.post("/api/auth/login", data={"username": email, "password": password})
        assert login.status_code == 200, login.text
        return {"Authorization": f"Bearer {login.json()['access_token']}"}

    return _register


@pytest_asyncio.fixture
async def auth(register) -> dict[str, str]:
    return await register()


@pytest.fixture
def fake_extractor(app: FastAPI) -> FakeExtractor:
    """Swap the analysis service for one backed by a fake LLM."""
    extractor = FakeExtractor()
    app.state.analysis = AnalysisService(extractor, app.state.cache, extraction_ttl=60)
    return extractor


def vacancy_payload(**overrides) -> dict:
    return {
        "title": "Python Developer",
        "company": "Acme",
        "description": "We need Python, FastAPI and PostgreSQL. Redis is a plus.",
        **overrides,
    }
