import pytest

from app.config import ConfigError, load_settings

API_ENV = {"GOOGLE_PLACES_API_KEY": "g-key"}
AGENT_ENV = {"OPENAI_API_KEY": "o-key", "GOOGLE_PLACES_API_KEY": "g-key"}


def test_api_role_requires_google_key() -> None:
    with pytest.raises(ConfigError, match="GOOGLE_PLACES_API_KEY"):
        load_settings({}, "api")


def test_agent_role_requires_openai_key() -> None:
    with pytest.raises(ConfigError, match="OPENAI_API_KEY"):
        load_settings({}, "agent")


def test_sql_server_without_database_is_refused() -> None:
    with pytest.raises(ConfigError, match="SQL_DATABASE"):
        load_settings({**API_ENV, "SQL_SERVER": "s"}, "api")
