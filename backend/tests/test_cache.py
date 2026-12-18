import fakeredis
import pytest
from redis.exceptions import ConnectionError as RedisConnectionError

from app.core.config import Settings
from app.services.cache import InMemoryCache, RedisCache, build_cache


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture(params=["memory", "redis"])
def cache(request, clock):
    if request.param == "memory":
        return InMemoryCache(clock)
    return RedisCache(fakeredis.FakeAsyncRedis(decode_responses=True))


async def test_set_get_delete(cache):
    assert await cache.get_json("k") is None
    await cache.set_json("k", {"a": [1, 2]}, ttl=60)
    assert await cache.get_json("k") == {"a": [1, 2]}
    await cache.delete("k")
    assert await cache.get_json("k") is None


async def test_delete_without_keys_is_a_noop(cache):
    await cache.delete()


async def test_incr_counts_up(cache):
    assert [await cache.incr("c", 60) for _ in range(3)] == [1, 2, 3]


async def test_in_memory_entries_expire(clock):
    cache = InMemoryCache(clock)
    await cache.set_json("k", 1, ttl=10)
    clock.now += 9
    assert await cache.get_json("k") == 1
    clock.now += 2
    assert await cache.get_json("k") is None


async def test_in_memory_counter_window_resets(clock):
    cache = InMemoryCache(clock)
    await cache.incr("c", 60)
    await cache.incr("c", 60)
    clock.now += 61
    assert await cache.incr("c", 60) == 1


async def test_in_memory_returns_copies(clock):
    cache = InMemoryCache(clock)
    await cache.set_json("k", {"items": [1]}, ttl=60)
    first = await cache.get_json("k")
    first["items"].append(2)
    assert await cache.get_json("k") == {"items": [1]}


async def test_redis_counter_gets_an_expiry():
    redis = fakeredis.FakeAsyncRedis(decode_responses=True)
    await RedisCache(redis).incr("c", 30)
    assert 0 < await redis.ttl("c") <= 30


async def test_redis_counter_heals_a_key_without_expiry():
    redis = fakeredis.FakeAsyncRedis(decode_responses=True)
    await redis.set("c", 5)  # e.g. a crash happened between INCR and EXPIRE
    assert await RedisCache(redis).incr("c", 30) == 6
    assert await redis.ttl("c") > 0


class BrokenRedis:
    """Every command fails like a dead server would."""

    def __getattr__(self, name):
        async def fail(*args, **kwargs):
            raise RedisConnectionError("down")

        return fail

    def pipeline(self, *args, **kwargs):
        raise RedisConnectionError("down")


async def test_redis_failures_are_swallowed():
    cache = RedisCache(BrokenRedis())
    assert await cache.get_json("k") is None
    await cache.set_json("k", 1, ttl=5)
    await cache.delete("k")
    assert await cache.incr("c", 5) == 0  # fail open: rate limiting is skipped, not enforced
    assert await cache.ping() is False


async def test_build_cache_without_redis_url_uses_memory():
    cache = await build_cache(Settings(_env_file=None, redis_url=None))
    assert cache.backend == "memory"


async def test_build_cache_falls_back_when_redis_is_unreachable():
    settings = Settings(_env_file=None, redis_url="redis://127.0.0.1:1/0")
    cache = await build_cache(settings)
    assert cache.backend == "memory"
