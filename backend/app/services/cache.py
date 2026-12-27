"""Cache abstraction with a Redis implementation and an in-process fallback.

Redis is an optimisation, never a hard dependency: every Redis failure is logged and
swallowed so a cache outage degrades performance instead of taking the API down.
"""

import json
import logging
import time
from collections.abc import Callable
from typing import Any, Protocol

from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.config import Settings

log = logging.getLogger(__name__)


class Cache(Protocol):
    backend: str

    async def get_json(self, key: str) -> Any | None: ...
    async def set_json(self, key: str, value: Any, ttl: int) -> None: ...
    async def delete(self, *keys: str) -> None: ...
    async def incr(self, key: str, ttl: int) -> int:
        """Increment a fixed-window counter; the window starts at the first increment."""
        ...

    async def ping(self) -> bool: ...
    async def close(self) -> None: ...


class InMemoryCache:
    """Single-process cache. Values are stored serialised, like in Redis."""

    backend = "memory"
    _MAX_ENTRIES = 10_000

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._data: dict[str, tuple[float, str]] = {}  # key -> (expires_at, json)

    def _purge(self) -> None:
        now = self._clock()
        for key in [k for k, (exp, _) in self._data.items() if exp <= now]:
            del self._data[key]

    def _live(self, key: str) -> tuple[float, str] | None:
        entry = self._data.get(key)
        if entry is None:
            return None
        if entry[0] <= self._clock():
            del self._data[key]
            return None
        return entry

    async def get_json(self, key: str) -> Any | None:
        entry = self._live(key)
        return None if entry is None else json.loads(entry[1])

    async def set_json(self, key: str, value: Any, ttl: int) -> None:
        if len(self._data) >= self._MAX_ENTRIES:
            self._purge()
        self._data[key] = (self._clock() + ttl, json.dumps(value))

    async def delete(self, *keys: str) -> None:
        for key in keys:
            self._data.pop(key, None)

    async def incr(self, key: str, ttl: int) -> int:
        entry = self._live(key)
        if entry is None:
            if len(self._data) >= self._MAX_ENTRIES:
                self._purge()
            self._data[key] = (self._clock() + ttl, "1")
            return 1
        count = int(entry[1]) + 1
        self._data[key] = (entry[0], str(count))
        return count

    async def ping(self) -> bool:
        return True

    async def close(self) -> None:
        self._data.clear()


class RedisCache:
    backend = "redis"

    def __init__(self, client: Redis) -> None:
        self._redis = client

    async def get_json(self, key: str) -> Any | None:
        try:
            raw = await self._redis.get(key)
        except RedisError:
            log.warning("Redis GET failed for %s", key, exc_info=True)
            return None
        if raw is None:
            return None
        try:
            return json.loads(raw)
        except ValueError:
            return None

    async def set_json(self, key: str, value: Any, ttl: int) -> None:
        try:
            await self._redis.set(key, json.dumps(value), ex=ttl)
        except RedisError:
            log.warning("Redis SET failed for %s", key, exc_info=True)

    async def delete(self, *keys: str) -> None:
        if not keys:
            return
        try:
            await self._redis.delete(*keys)
        except RedisError:
            log.warning("Redis DEL failed for %s", keys, exc_info=True)

    async def incr(self, key: str, ttl: int) -> int:
        try:
            async with self._redis.pipeline(transaction=True) as pipe:
                pipe.incr(key)
                pipe.ttl(key)
                count, remaining = await pipe.execute()
            if remaining == -1:  # no expiry yet (first hit, or a crash between INCR and EXPIRE)
                await self._redis.expire(key, ttl)
            return int(count)
        except RedisError:
            log.warning("Redis INCR failed for %s", key, exc_info=True)
            return 0  # fail open: a cache outage must not block users

    async def ping(self) -> bool:
        try:
            return bool(await self._redis.ping())
        except RedisError:
            return False

    async def close(self) -> None:
        await self._redis.aclose()


async def build_cache(settings: Settings) -> Cache:
    if not settings.redis_url:
        return InMemoryCache()
    client = Redis.from_url(
        settings.redis_url,
        decode_responses=True,
        socket_connect_timeout=2,
        socket_timeout=2,
    )
    cache = RedisCache(client)
    if await cache.ping():
        log.info("Using Redis cache")
        return cache
    log.warning("Redis is not reachable at startup, falling back to the in-memory cache")
    await cache.close()
    return InMemoryCache()
