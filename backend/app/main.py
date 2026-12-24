import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.routes import ai, auth, health, stats, vacancies
from app.core.config import Settings, get_settings
from app.db.base import Base
from app.db.session import create_engine
from app.services.analysis import build_analysis_service
from app.services.cache import build_cache
from app.services.letters import build_letter_service

log = logging.getLogger("jobpilot")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine = create_engine(settings.database_url)
        app.state.engine = engine
        app.state.sessionmaker = async_sessionmaker(engine, expire_on_commit=False)
        if settings.auto_create_tables:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)

        cache = await build_cache(settings)
        app.state.cache = cache
        app.state.analysis = build_analysis_service(settings, cache)
        app.state.letters = build_letter_service(settings)
        log.info("Started: cache=%s, environment=%s", cache.backend, settings.environment)
        try:
            yield
        finally:
            await app.state.analysis.aclose()
            await app.state.letters.aclose()
            await cache.close()
            await engine.dispose()

    app = FastAPI(
        title=settings.app_name,
        version="1.0.0",
        description="Job-search tracker with AI-assisted vacancy analysis.",
        lifespan=lifespan,
    )
    app.state.settings = settings

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(health.router, prefix="/api")
    app.include_router(auth.router, prefix="/api")
    app.include_router(vacancies.router, prefix="/api")
    app.include_router(ai.router, prefix="/api")
    app.include_router(stats.router, prefix="/api")
    return app


# Run with: uvicorn app.main:create_app --factory
