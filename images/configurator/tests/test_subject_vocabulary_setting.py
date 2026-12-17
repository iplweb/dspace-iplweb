"""SUBJECT_VOCABULARY: vocabulary of the subject keywords and the hierarchical browse.

.env.example gives a new installation dyscypliny; docker-compose.yml's
${SUBJECT_VOCABULARY:-srsc} is what an .env without it gets, and the
configurator shows that default. It is listed under "Search and browse" and
recreates the backend, cron and the Angular frontend (its subject browse tree).
"""

from dspace_configurator.core.groups import classify
from dspace_configurator.core.stack import Compose, affected_services, parse_env_example

from .conftest import REPO


def _setting():
    return next(s for s in parse_env_example((REPO / ".env.example").read_text()) if s.key == "SUBJECT_VOCABULARY")


def test_new_installation_value_and_description():
    s = _setting()
    assert s.default == "dyscypliny" and not s.example
    assert "srsc" in s.description and "docs/site.md#subject-vocabulary" in s.description


def test_in_search_and_browse():
    assert classify(_setting()) == "search"


def test_unset_means_srsc_and_recreates_what_reads_it():
    compose = Compose.load([REPO / "docker-compose.yml"])
    assert compose.defaults["SUBJECT_VOCABULARY"] == "srsc"
    assert {"backend", "cron", "frontend"} <= set(affected_services(["SUBJECT_VOCABULARY"], compose))


def test_dbn_descriptors_setting():
    s = next(s for s in parse_env_example((REPO / ".env.example").read_text()) if s.key == "SUBJECT_DBN")
    assert s.example and "docs/site.md#descriptors-of-the-national-library-dbn" in s.description
    assert classify(s) == "search"
    compose = Compose.load([REPO / "docker-compose.yml"])
    assert compose.defaults["SUBJECT_DBN"] == "false"
    assert {"backend", "cron"} <= set(affected_services(["SUBJECT_DBN"], compose))
