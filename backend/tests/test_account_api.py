"""Changing the password, deleting the account, and how often a password may be guessed."""

import httpx
import jwt
import pytest
from sqlalchemy import func, select, update

from app.main import create_app
from app.models import StatusChange, User, Vacancy
from tests.conftest import make_settings, vacancy_payload

EMAIL = "alice@example.com"
PASSWORD = "password123"
WRONG = "not-the-password"


async def login(client, password: str = PASSWORD, email: str = EMAIL) -> httpx.Response:
    return await client.post("/api/auth/login", data={"username": email, "password": password})


async def me(client, headers) -> int:
    return (await client.get("/api/auth/me", headers=headers)).status_code


def bearer(response: httpx.Response) -> dict[str, str]:
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


class TestChangePassword:
    async def change(self, client, headers, current=PASSWORD, new="a-new-password"):
        return await client.post(
            "/api/auth/password",
            headers=headers,
            json={"current_password": current, "new_password": new},
        )

    async def test_it_signs_out_everywhere_except_here(self, client, auth):
        other_device = bearer(await login(client))

        response = await self.change(client, auth)

        assert response.status_code == 200
        assert await me(client, bearer(response)) == 200
        assert await me(client, auth) == 401
        assert await me(client, other_device) == 401
        assert (await login(client, "a-new-password")).status_code == 200
        assert (await login(client, PASSWORD)).status_code == 401

    async def test_it_needs_the_current_password(self, client, auth):
        response = await self.change(client, auth, current=WRONG)

        assert response.status_code == 400  # a 401 would make the client drop its good session
        assert await me(client, auth) == 200
        assert (await login(client)).status_code == 200

    @pytest.mark.parametrize("new", ["short", "я" * 40])
    async def test_the_new_password_follows_the_rules_for_passwords(self, client, auth, new):
        assert (await self.change(client, auth, new=new)).status_code == 422
        assert (await login(client)).status_code == 200

    async def test_it_needs_a_session(self, client, auth):
        assert (await self.change(client, {})).status_code == 401


class TestDeleteAccount:
    async def delete(self, client, headers, password=PASSWORD):
        return await client.post(
            "/api/auth/delete-account", headers=headers, json={"password": password}
        )

    async def test_it_removes_everything_of_this_user_and_nothing_else(self, client, app, register):
        alice, bob = await register(EMAIL), await register("bob@example.com")
        for owner in (alice, alice, bob):
            created = await client.post("/api/vacancies", headers=owner, json=vacancy_payload())
            assert created.status_code == 201

        assert (await self.delete(client, alice)).status_code == 204

        assert await me(client, alice) == 401
        assert (await login(client)).status_code == 401
        async with app.state.sessionmaker() as session:
            for model in (User, Vacancy, StatusChange):
                count = await session.scalar(select(func.count()).select_from(model))
                assert count == 1, model  # what is left is Bob's
        assert (await client.get("/api/vacancies", headers=bob)).json()["total"] == 1

    async def test_it_needs_the_password(self, client, auth):
        assert (await self.delete(client, auth, WRONG)).status_code == 400
        assert await me(client, auth) == 200

    async def test_an_old_token_does_not_open_a_new_account(self, client, app, auth):
        """SQLite gives the id of the last deleted row to the next one."""
        assert (await client.get("/api/stats", headers=auth)).status_code == 200  # fills the cache
        assert (await self.delete(client, auth)).status_code == 204

        async with app.state.sessionmaker() as session:
            session.add(User(id=1, email="eve@example.com", hashed_password="x", skills=[]))
            await session.commit()

        assert await me(client, auth) == 401


async def test_sessions_from_before_the_update_stay_valid(client, app, auth):
    """The migration leaves an empty key, and old tokens have none."""
    async with app.state.sessionmaker() as session:
        await session.execute(update(User).values(session_key=""))
        await session.commit()
    token = jwt.encode(
        {"sub": "1", "exp": 9999999999}, make_settings().secret_key, algorithm="HS256"
    )
    assert await me(client, {"Authorization": f"Bearer {token}"}) == 200
    assert await me(client, auth) == 401


class TestGuessing:
    @pytest.fixture
    async def limited(self):
        """An application with low limits, and clients that call it from chosen addresses."""
        settings = make_settings(login_attempts_per_account=3, auth_attempts_per_address=8)
        app = create_app(settings)
        clients: list[httpx.AsyncClient] = []

        def client_from(address: str) -> httpx.AsyncClient:
            transport = httpx.ASGITransport(app=app, client=(address, 1234))
            clients.append(httpx.AsyncClient(transport=transport, base_url="http://test"))
            return clients[-1]

        async with app.router.lifespan_context(app):
            await self.sign_up(client_from("10.0.0.99"), EMAIL)
            await self.sign_up(client_from("10.0.0.98"), "bob@example.com")
            client_from.app = app
            yield client_from
            for client in clients:
                await client.aclose()
            async with app.state.engine.begin() as conn:
                await conn.run_sync(User.metadata.drop_all)

    async def sign_up(self, client, email: str) -> httpx.Response:
        return await client.post("/api/auth/register", json={"email": email, "password": PASSWORD})

    async def test_an_account_is_closed_to_the_guesser_but_not_to_its_owner(self, limited):
        guesser, owner = limited("10.0.0.1"), limited("10.0.0.2")
        codes = [(await login(guesser, WRONG)).status_code for _ in range(4)]
        assert codes == [401, 401, 401, 429]

        blocked = await login(guesser, email="ALICE@example.com")  # right, but too late
        assert blocked.status_code == 429
        assert blocked.json()["detail"] == "Too many attempts, please try again in 15 minutes"
        assert blocked.headers["Retry-After"] == "900"

        assert (await login(owner)).status_code == 200
        assert (await login(guesser, email="bob@example.com")).status_code == 200

    async def test_the_right_password_starts_the_count_again(self, limited):
        client = limited("10.0.0.1")
        for _ in range(2):
            for password, expected in ((WRONG, 401), (WRONG, 401), (PASSWORD, 200)):
                assert (await login(client, password)).status_code == expected

    async def test_one_address_cannot_try_many_accounts_or_open_many(self, limited):
        client = limited("10.0.0.1")
        for i in range(4):
            assert (await login(client, WRONG, f"user{i}@example.com")).status_code == 401
            assert (await self.sign_up(client, f"new{i}@example.com")).status_code == 201

        assert (await login(client, WRONG, "one-more@example.com")).status_code == 429
        assert (await self.sign_up(client, "one-more@example.com")).status_code == 429
        assert (await self.sign_up(limited("10.0.0.2"), "one-more@example.com")).status_code == 201

    @pytest.mark.parametrize(
        ("path", "body"),
        [
            ("password", {"current_password": WRONG, "new_password": "a-new-password"}),
            ("delete-account", {"password": WRONG}),
        ],
    )
    async def test_a_stolen_token_does_not_help_guessing(self, limited, path, body):
        client = limited("10.0.0.1")
        headers = bearer(await login(client))
        codes = [
            (await client.post(f"/api/auth/{path}", headers=headers, json=body)).status_code
            for _ in range(4)
        ]
        assert codes == [400, 400, 400, 429]

    async def test_the_cache_holds_no_email_addresses(self, limited):
        await login(limited("10.0.0.1"), WRONG)
        keys = list(limited.app.state.cache._data)
        assert any(key.startswith("rl:password:10.0.0.1:") for key in keys)
        assert not any("alice" in key for key in keys)
