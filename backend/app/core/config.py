from functools import lru_cache
from typing import Annotated, Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

INSECURE_DEFAULT_SECRET = "change-me-in-production"  # noqa: S105


class Settings(BaseSettings):
    """Application settings, read from environment variables or a `.env` file."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "JobPilot"
    environment: Literal["dev", "test", "prod"] = "dev"

    # Database. SQLite is supported for tests, PostgreSQL is the real target.
    database_url: str = "postgresql+asyncpg://jobpilot:jobpilot@localhost:5432/jobpilot"
    auto_create_tables: bool = False  # tests/dev only; production uses Alembic migrations

    # Redis is optional: without it the app falls back to an in-process cache.
    redis_url: str | None = None
    cache_ttl_seconds: int = 60
    extraction_cache_ttl_seconds: int = 60 * 60 * 24

    # Auth
    secret_key: str = INSECURE_DEFAULT_SECRET
    access_token_expire_minutes: int = 60 * 24
    bcrypt_rounds: int = 12
    # Guessing passwords: attempts from one address in a window, on one account and in total.
    auth_window_seconds: int = 15 * 60
    login_attempts_per_account: int = 10
    auth_attempts_per_address: int = 100

    # CORS: a JSON list or a comma-separated string
    cors_origins: Annotated[list[str], NoDecode] = [
        "http://localhost:5173",
        "http://localhost:3000",
    ]

    # AI. Without a key the heuristic analyzer is used.
    anthropic_api_key: str | None = None
    llm_model: str = "claude-haiku-5-5"
    llm_timeout_seconds: float = 20.0
    ai_rate_limit_per_minute: int = 10

    @model_validator(mode="before")
    @classmethod
    def _split_cors_origins(cls, data: dict) -> dict:
        origins = data.get("cors_origins")
        if isinstance(origins, str):
            data["cors_origins"] = [o.strip() for o in origins.split(",") if o.strip()]
        return data

    @model_validator(mode="after")
    def _require_real_secret_in_prod(self) -> "Settings":
        if self.environment == "prod" and (
            self.secret_key == INSECURE_DEFAULT_SECRET or len(self.secret_key) < 32
        ):
            raise ValueError("SECRET_KEY must be set to a random value of 32+ characters in prod")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
