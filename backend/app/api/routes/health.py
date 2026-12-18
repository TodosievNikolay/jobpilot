from fastapi import APIRouter, HTTPException, status
from sqlalchemy import text

from app.api.deps import CacheDep, SessionDep

router = APIRouter(tags=["health"])


@router.get("/health")
async def health(session: SessionDep, cache: CacheDep) -> dict[str, str]:
    """Liveness/readiness probe: checks the database and reports the cache backend."""
    try:
        await session.execute(text("SELECT 1"))
    except Exception:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Database is unavailable"
        ) from None
    return {"status": "ok", "cache": cache.backend if await cache.ping() else "unavailable"}
