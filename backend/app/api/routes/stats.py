from fastapi import APIRouter

from app.api.deps import CacheDep, CurrentUser, SessionDep, SettingsDep
from app.schemas.stats import Stats
from app.services.stats import compute_stats

router = APIRouter(prefix="/stats", tags=["stats"])


@router.get("", response_model=Stats)
async def get_stats(
    session: SessionDep, user: CurrentUser, cache: CacheDep, settings: SettingsDep
) -> Stats:
    key = f"stats:{user.id}"
    cached = await cache.get_json(key)
    if cached is not None:
        return Stats.model_validate(cached)
    stats = await compute_stats(session, user)
    await cache.set_json(key, stats.model_dump(mode="json"), settings.cache_ttl_seconds)
    return stats
