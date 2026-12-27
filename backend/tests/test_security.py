import jwt
import pytest

from app.core.config import INSECURE_DEFAULT_SECRET
from app.core.security import (
    TokenData,
    TokenError,
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password,
)
from tests.conftest import make_settings

SECRET = "x" * 40


async def test_password_roundtrip():
    hashed = await hash_password("correct horse", rounds=4)
    assert hashed != "correct horse"
    assert await verify_password("correct horse", hashed)
    assert not await verify_password("wrong horse", hashed)


async def test_verify_password_rejects_garbage_hash():
    assert not await verify_password("anything", "not-a-bcrypt-hash")


def test_token_roundtrip():
    token = create_access_token(42, SECRET, expires_minutes=5, session_key="abc")
    assert decode_access_token(token, SECRET) == TokenData(user_id=42, session_key="abc")


def test_a_token_from_before_session_keys_has_an_empty_one():
    token = jwt.encode({"sub": "42", "exp": 9999999999}, SECRET, algorithm="HS256")
    assert decode_access_token(token, SECRET) == TokenData(user_id=42, session_key="")


def test_expired_token_is_rejected():
    token = create_access_token(42, SECRET, expires_minutes=-1)
    with pytest.raises(TokenError):
        decode_access_token(token, SECRET)


def test_token_signed_with_another_secret_is_rejected():
    token = create_access_token(42, "y" * 40, expires_minutes=5)
    with pytest.raises(TokenError):
        decode_access_token(token, SECRET)


def test_token_without_subject_is_rejected():
    token = jwt.encode({"exp": 9999999999}, SECRET, algorithm="HS256")
    with pytest.raises(TokenError):
        decode_access_token(token, SECRET)


def test_none_algorithm_is_rejected():
    token = jwt.encode({"sub": "1", "exp": 9999999999}, key=None, algorithm="none")
    with pytest.raises(TokenError):
        decode_access_token(token, SECRET)


def test_prod_refuses_the_default_secret():
    with pytest.raises(ValueError, match="SECRET_KEY"):
        make_settings(environment="prod", secret_key=INSECURE_DEFAULT_SECRET)


def test_prod_accepts_a_strong_secret():
    assert make_settings(environment="prod", secret_key="s" * 40).environment == "prod"


def test_cors_origins_accept_a_comma_separated_string():
    settings = make_settings(cors_origins="http://a.test, http://b.test")
    assert settings.cors_origins == ["http://a.test", "http://b.test"]
