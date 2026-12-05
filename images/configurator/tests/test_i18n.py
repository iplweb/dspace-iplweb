"""Language files (dspace_configurator/i18n/<code>.json): completeness, negotiation, fallback."""

import json
import re

import pytest
from starlette.testclient import TestClient

from dspace_configurator import i18n
from dspace_configurator.core.groups import GROUPS
from dspace_configurator.web.app import LANG_COOKIE, create_app

from .test_web import BASE, TOKEN

PLACEHOLDER = re.compile(r"\{([a-z_]+)\}")
EN = i18n.CATALOGS["en"]
TRANSLATIONS = [code for code in i18n.LANGUAGES if code != "en"]
MACHINE = ["fr", "es", "de", "uk", "cs", "zh-Hans", "ja"]


@pytest.fixture
def app(project, catalog):
    (project / "postgres").mkdir()
    return create_app(project, catalog, TOKEN)


def _client(app, accept_language: str | None = None) -> TestClient:
    headers = {"accept-language": accept_language} if accept_language is not None else {}
    return TestClient(app, base_url=BASE, headers=headers)


# --- the files ----------------------------------------------------------------------------


def test_expected_languages_are_there():
    assert set(i18n.LANGUAGES) >= {"pl", "en", *MACHINE}
    assert i18n.LANGUAGES[:2] == ("pl", "en")


@pytest.mark.parametrize("code", i18n.LANGUAGES)
def test_file_is_valid_json_with_metadata(code):
    path = i18n.HERE / f"{code}.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    assert isinstance(data["_language"], str) and data["_language"]
    assert isinstance(data["_english_name"], str) and data["_english_name"]
    assert isinstance(data["_machine_translated"], bool)
    assert all(isinstance(v, str) for k, v in data.items() if not k.startswith("_"))


@pytest.mark.parametrize("code", TRANSLATIONS)
def test_same_keys_as_english(code):
    keys = {k for k in i18n.CATALOGS[code] if not k.startswith("_")}
    english = {k for k in EN if not k.startswith("_")}
    assert sorted(english - keys) == [], "missing"
    assert sorted(keys - english) == [], "extra"


@pytest.mark.parametrize("code", TRANSLATIONS)
def test_placeholders_preserved(code):
    wrong = {
        key: value
        for key, value in i18n.CATALOGS[code].items()
        if not key.startswith("_") and set(PLACEHOLDER.findall(value)) != set(PLACEHOLDER.findall(EN[key]))
    }
    assert wrong == {}


@pytest.mark.parametrize("code", TRANSLATIONS)
def test_no_empty_strings_unless_empty_in_english(code):
    empty = [k for k, v in i18n.CATALOGS[code].items() if not k.startswith("_") and not v and EN[k]]
    assert empty == []


@pytest.mark.parametrize("code", MACHINE)
def test_machine_translations_are_marked(code):
    assert i18n.CATALOGS[code]["_machine_translated"] is True
    assert i18n.is_machine_translated(code)
    # actually translated, not copied from English
    assert i18n.CATALOGS[code]["start.title"] != EN["start.title"]


def test_reference_languages_are_not_marked():
    assert not i18n.is_machine_translated("en") and not i18n.is_machine_translated("pl")


def test_every_group_and_featured_setting_has_english_texts():
    for g in GROUPS:
        assert EN[f"groups.{g.id}.name"] and EN[f"groups.{g.id}.description"]
        for f in g.featured:
            assert EN[f"{f.i18n_key}.label"]
            for value in f.choices:
                assert EN[f"{f.i18n_key}.choice:{value}"]


def test_core_messages_have_their_placeholders():
    for cid, pattern in i18n.CORE_MESSAGES:
        assert set(PLACEHOLDER.findall(EN[f"core.{cid}"])) == set(pattern.groupindex), cid


# --- lookup and fallback --------------------------------------------------------------------


def test_fallback_to_english_for_a_missing_key(monkeypatch):
    french = dict(i18n.CATALOGS["fr"])
    del french["start.title"]
    french["nav.start"] = ""  # empty counts as missing
    monkeypatch.setitem(i18n.CATALOGS, "fr", french)
    assert i18n.text("fr", "start.title") == EN["start.title"]
    assert i18n.text("fr", "nav.start") == EN["nav.start"]
    assert i18n.text("fr", "search.no_results", q="x") == french["search.no_results"].replace("{q}", "x")


def test_unknown_key_is_never_blank(caplog):
    assert i18n.text("fr", "no.such.key") == "no.such.key"
    assert "no.such.key" in caplog.text


def test_fill_leaves_other_braces_alone():
    assert i18n.fill('{"key": "text"} {n}', n=3) == '{"key": "text"} 3'
    assert i18n.fill("{n} {missing}", n=1) == "1 {missing}"


def test_core_message_in_every_language():
    for code in i18n.LANGUAGES:
        message = i18n.core_message(code, "too large: 900 KiB, at most 512 KiB")
        assert "900" in message and "512" in message
    assert i18n.core_message("ja", "something new") == "something new"
    assert i18n.core_message("en", "expected an integer") == "expected an integer"


# --- negotiation ------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        ("zh-CN", "zh-Hans"),
        ("zh-CN,zh;q=0.9,en;q=0.8", "zh-Hans"),
        ("zh-Hans-SG", "zh-Hans"),
        ("zh", "zh-Hans"),
        ("ja-JP", "ja"),
        ("ja-JP,ja;q=0.9", "ja"),
        ("fr-CA", "fr"),
        ("fr-CH, fr;q=0.9, en;q=0.8", "fr"),
        ("de-AT", "de"),
        ("es-419", "es"),
        ("uk-UA", "uk"),
        ("cs", "cs"),
        ("en-GB", "en"),
        ("pl-PL", "pl"),
        ("ko, en;q=0.5", "en"),
        ("en;q=0.5, de;q=0.9", "de"),  # quality, not position
        ("de;q=0, fr", "fr"),  # q=0 means "not this one"
        ("zh-TW, en;q=0.5", "en"),  # Traditional Chinese: no file, Simplified is not a substitute
        ("ko", None),
        ("", None),
        ("*", None),
        ("fr;q=bogus, es", "es"),
    ],
)
def test_negotiate(header, expected):
    assert i18n.negotiate(header) == expected


@pytest.mark.parametrize(
    ("header", "lang", "marker"),
    [
        ("zh-CN", "zh-Hans", i18n.CATALOGS["zh-Hans"]["start.title"]),
        ("ja-JP", "ja", i18n.CATALOGS["ja"]["start.title"]),
        ("fr-CA", "fr", i18n.CATALOGS["fr"]["start.title"]),
    ],
)
def test_accept_language_picks_the_page_language(app, header, lang, marker):
    with _client(app, header) as c:
        page = c.get(f"/start?token={TOKEN}").text
    assert f'<html lang="{lang}">' in page
    assert marker in page


# --- the menu -----------------------------------------------------------------------------


def test_menu_lists_every_language_file(app):
    with _client(app) as c:
        page = c.get(f"/start?token={TOKEN}").text
    menu = page[page.index('<select name="lang"') : page.index("</select>")]
    for code in i18n.LANGUAGES:
        assert f'<option value="{code}" lang="{code}"' in menu
        assert i18n.NAMES[code] in menu
    assert menu.count("<option") == len(i18n.LANGUAGES)
    assert '<option value="pl" lang="pl" selected>' in menu
    assert '<label for="langsel">' in page  # labelled, and a plain GET form: works without JavaScript
    assert '<form method="get" action="/start" class="langs"' in page


def test_menu_keeps_the_other_query_parameters(app):
    with _client(app) as c:
        c.get(f"/start?token={TOKEN}")
        page = c.get("/search?q=mail").text
    form = page[page.index('class="langs"') : page.index("</form>", page.index('class="langs"'))]
    assert '<input type="hidden" name="q" value="mail">' in form
    assert 'name="token"' not in form


def test_choice_is_remembered_in_a_cookie(app):
    with _client(app) as c:
        c.get(f"/start?token={TOKEN}")
        chosen = c.get("/start?lang=ja")
        assert '<html lang="ja">' in chosen.text
        assert f"{LANG_COOKIE}=ja" in chosen.headers["set-cookie"]
        assert '<html lang="ja">' in c.get("/start").text  # remembered
        assert '<html lang="ja">' in c.get("/group/mail").text
        # a code in another case or a regional variant selects the file too
        assert '<html lang="zh-Hans">' in c.get("/start?lang=zh-hans").text
        assert '<html lang="fr">' in c.get("/start?lang=fr-CA").text
        assert '<html lang="fr">' in c.get("/start").text
        # an unknown code changes nothing
        unknown = c.get("/start?lang=xx")
        assert '<html lang="fr">' in unknown.text and "set-cookie" not in unknown.headers


def test_cookie_beats_accept_language(app):
    with _client(app, "de") as c:
        c.get(f"/start?token={TOKEN}")
        assert '<html lang="de">' in c.get("/start").text
        c.get("/start?lang=cs")
        assert '<html lang="cs">' in c.get("/start").text


def test_machine_translation_note(app):
    with _client(app) as c:
        c.get(f"/start?token={TOKEN}")
        assert 'class="mt-note"' not in c.get("/start").text
        assert 'class="mt-note"' not in c.get("/start?lang=en").text
        for code in MACHINE:
            page = c.get(f"/start?lang={code}").text
            assert 'class="mt-note"' in page, code
            assert i18n.CATALOGS[code]["app.machine_translated"] in page, code


@pytest.mark.parametrize("code", MACHINE)
def test_pages_render_in_every_language(app, code):
    with _client(app) as c:
        c.get(f"/start?token={TOKEN}&lang={code}")
        for url in ("/start", "/group/mail", "/group/appearance", "/group/database", "/search?q=handle", "/summary"):
            response = c.get(url)
            assert response.status_code == 200, (code, url)
            assert f'<html lang="{code}">' in response.text
            assert i18n.CATALOGS[code]["groups.mail.name"] in response.text


def test_missing_translation_falls_back_in_the_page(app, monkeypatch):
    french = dict(i18n.CATALOGS["fr"])
    del french["start.title"]
    monkeypatch.setitem(i18n.CATALOGS, "fr", french)
    with _client(app, "fr") as c:
        page = c.get(f"/start?token={TOKEN}").text
    assert EN["start.title"] in page
    assert "start.title" not in page
