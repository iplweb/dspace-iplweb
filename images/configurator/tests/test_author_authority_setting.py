"""AUTHOR_AUTHORITY_KEYS and BPP_URL: authors with BPP authority keys.

AUTHOR_AUTHORITY_KEYS reaches the backend and cron through the whole .env
(apply-site.sh turns it into DSpace keys); BPP_URL only the plain frontend,
which links authors to BPP. Both are off when unset and listed under
"Identifiers".
"""

from dspace_configurator.core.groups import classify
from dspace_configurator.core.stack import Compose, affected_services, parse_env_example

from .conftest import REPO


def _setting(key):
    return next(s for s in parse_env_example((REPO / ".env.example").read_text()) if s.key == key)


def test_off_by_default_and_documented():
    keys = _setting("AUTHOR_AUTHORITY_KEYS")
    assert keys.example and keys.default == "true"
    assert "docs/configuration.md#authors-with-authority-keys-bpp" in keys.description
    url = _setting("BPP_URL")
    assert url.example and url.default.startswith("https://")


def test_in_identifiers():
    assert classify(_setting("AUTHOR_AUTHORITY_KEYS")) == "identifiers"
    assert classify(_setting("BPP_URL")) == "identifiers"


def test_recreates_what_reads_it():
    compose = Compose.load([REPO / "docker-compose.yml"])
    assert {"backend", "cron"} <= set(affected_services(["AUTHOR_AUTHORITY_KEYS"], compose))
    assert "BPP_URL" in compose.services["plain"]["environment"]


def test_author_suggest_settings():
    """AUTHOR_SUGGEST and its settings (docs/configuration.md#author-suggestions-bpp-and-orcid)."""
    suggest = _setting("AUTHOR_SUGGEST")
    assert suggest.example and "docs/configuration.md#author-suggestions-bpp-and-orcid" in suggest.description
    for key in ("AUTHOR_SUGGEST", "AUTHOR_SUGGEST_BPP_AUTHORS", "AUTHOR_SUGGEST_ORCID_CLIENT_ID",
                "AUTHOR_SUGGEST_ORCID_CLIENT_SECRET"):
        assert classify(_setting(key)) == "identifiers", key
    compose = Compose.load([REPO / "docker-compose.yml"])
    assert "backend" in set(affected_services(["AUTHOR_SUGGEST", "AUTHOR_SUGGEST_ORCID_CLIENT_SECRET"], compose))
