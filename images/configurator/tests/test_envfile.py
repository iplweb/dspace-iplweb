import os
import stat

import pytest

from dspace_configurator.core.envfile import MANAGED_SECTION, EnvFile, encode_value, parse_value

from .conftest import ENV_EXAMPLE, REPO

TRICKY = (
    "# comment\n"
    "\n"
    "A=$${dspace.dir}/x\n"
    "B='single $$ # not comment'\n"
    'C="double $${x} \\"q\\" \\\\ back # in"\n'
    "D=value # comment\n"
    "E=value#nocomment\n"
    "F=  spaced  \n"
    'G="multi\nline"\n'
    "H=${A}-ref\n"
    "export L=exp\n"
    "   # indented comment\r\n"
    "C2=#abc\n"
    "NOEOL=last"
)


def test_round_trip_is_byte_identical():
    assert EnvFile.parse(TRICKY).render() == TRICKY


def test_round_trip_of_repository_files():
    for name in (".env.example", ".env"):
        path = REPO / name
        if path.exists():
            text = path.read_text(encoding="utf-8")
            assert EnvFile.parse(text).render() == text


def test_values_match_compose():
    # Expected values verified with "docker compose config" (compose v5).
    values = EnvFile.parse(TRICKY).values()
    assert values["A"] == "${dspace.dir}/x"
    assert values["B"] == "single $$ # not comment"
    assert values["C"] == 'double ${x} "q" \\ back # in'
    assert values["D"] == "value"
    assert values["E"] == "value#nocomment"
    assert values["F"] == "spaced"
    assert values["G"] == "multi\nline"
    assert values["H"] == "${A}-ref"  # compose reference kept as such
    assert values["L"] == "exp"
    assert values["C2"] == "#abc"
    assert values["NOEOL"] == "last"


@pytest.mark.parametrize(
    "value",
    [
        "plain",
        "${dspace.dir}/assetstore",
        "a$b$$c",
        "with space",
        " leading",
        "x #y",
        "it's $5",
        'say "hi"',
        "multi\nline",
        "back\\slash",
        "'quoted'",
        "",
        "#hash",
        "${DSPACE_PUBLIC_URL}/mcp",
    ],
)
def test_encode_decode(value):
    encoded = encode_value(value)
    decoded, suffix = parse_value(encoded)
    assert decoded == value
    assert suffix == ""


def test_dollar_escaping():
    assert encode_value("${dspace.dir}/x") == "$${dspace.dir}/x"
    assert encode_value("pa$$word") == "pa$$$$word"
    # Compose references (upper case) are kept, so they keep working.
    assert encode_value("${DSPACE_PUBLIC_URL}/mcp") == "${DSPACE_PUBLIC_URL}/mcp"
    assert encode_value("a b") == "a b"
    assert encode_value("a #b") == "'a #b'"
    assert encode_value(" a $b") == '" a $$b"'


def test_set_existing_keeps_inline_comment_and_rest():
    env = EnvFile.parse("# head\nA=1   # one\nB=2\n")
    env.set("A", "x y")
    assert env.render() == "# head\nA=x y   # one\nB=2\n"


def test_set_unchanged_value_keeps_line():
    env = EnvFile.parse("A='1'\n")
    env.set("A", "1")
    assert env.render() == "A='1'\n"


def test_set_uncomments_slot_and_unset_comments_out():
    env = EnvFile.parse(ENV_EXAMPLE)
    env.set("CRON_PORT", "3013")
    assert "\nCRON_PORT=3013                 # Cronicle panel, bound to 127.0.0.1 only\n" in env.render()
    # the indented example line is not a slot
    env.set("HTTP_PORT", "8080")
    assert "\nHTTP_PORT=8080\n# Local test" in env.render()
    assert "#   HTTP_PORT=8088\n" in env.render()
    assert env.unset("CRON_PORT")
    assert "\n# CRON_PORT=3013                 # Cronicle panel" in env.render()
    assert env.get("CRON_PORT") is None
    env.set("CRON_PORT", "3014")  # reuses the slot, no duplicates
    assert env.render().count("CRON_PORT=") == 1


def test_new_key_goes_to_section_or_managed_section():
    env = EnvFile.parse(ENV_EXAMPLE)
    env.set("NEW_SITE_KEY", "1", section="Site")
    text = env.render()
    assert "TZ=Europe/Warsaw\nNEW_SITE_KEY=1\n\n# --- Secrets" in text
    env.set("dspace__P__shortname", "Repo")
    env.set("dspace__P__other", "x")
    text = env.render()
    assert text.endswith(f"# --- {MANAGED_SECTION} " + "-" * 48 + "\ndspace__P__shortname=Repo\ndspace__P__other=x\n")
    assert text.count(MANAGED_SECTION) == 1


def test_append_to_file_without_final_newline():
    env = EnvFile.parse("A=1")
    env.set("B", "2")
    assert env.render() == f"A=1\n\n# --- {MANAGED_SECTION} " + "-" * 48 + "\nB=2\n"


def test_save_is_atomic_keeps_mode_and_backup(tmp_path):
    path = tmp_path / ".env"
    path.write_text("A=1\n")
    path.chmod(0o600)
    env = EnvFile.load(path)
    env.set("A", "2")
    env.save(path, backup=tmp_path / ".env.bak")
    assert path.read_text() == "A=2\n"
    assert (tmp_path / ".env.bak").read_text() == "A=1\n"
    assert stat.S_IMODE(os.stat(path).st_mode) == 0o600
    assert stat.S_IMODE(os.stat(tmp_path / ".env.bak").st_mode) == 0o600
    assert sorted(p.name for p in tmp_path.iterdir()) == [".env", ".env.bak"]
