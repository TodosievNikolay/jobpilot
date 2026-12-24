from collections.abc import AsyncIterator

from fastapi import Request
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, create_async_engine
from sqlalchemy.pool import StaticPool


def create_engine(url: str) -> AsyncEngine:
    kwargs: dict = {}
    is_sqlite = url.startswith("sqlite")
    if is_sqlite and (":memory:" in url or url.endswith("://")):
        # One shared connection, otherwise every connection would see its own empty database.
        kwargs.update(poolclass=StaticPool, connect_args={"check_same_thread": False})
    elif not is_sqlite:
        kwargs.update(pool_pre_ping=True)

    engine = create_async_engine(url, **kwargs)

    if is_sqlite:

        @event.listens_for(engine.sync_engine, "connect")
        def _enable_sqlite_foreign_keys(dbapi_connection, _record) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return engine


async def release_connection(session: AsyncSession) -> None:
    """Give the connection back to the pool before slow work that needs no database.

    A session keeps its connection from the first query to the end of the transaction, so
    waiting for the LLM would block one for seconds. Loaded objects stay usable, because the
    sessions are made with `expire_on_commit=False`; a rollback would expire them.
    """
    await session.commit()


async def get_session(request: Request) -> AsyncIterator[AsyncSession]:
    async with request.app.state.sessionmaker() as session:
        yield session
