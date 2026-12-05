import os
import stat
import struct
import zlib
from pathlib import Path

import pytest

from dspace_configurator.core.pgconf import PgLocal, check
from dspace_configurator.core.site import SLOTS_BY_ID, SiteDir, SiteError, check_content, image_size, site_root


def png(width=4, height=2) -> bytes:
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    raw = b"".join(b"\x00" + b"\x00\x00\x00" * width for _ in range(height))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


SVG = b'<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'
LANGS = ["en", "pl", "de", "pt-BR"]


def test_image_size():
    assert image_size(png(40, 12)) == (40, 12)
    assert image_size(b"GIF89a" + struct.pack("<HH", 7, 9) + b"\x00" * 8) == (7, 9)
    assert image_size(b"not an image") is None


@pytest.mark.parametrize(
    "slot,name,data,error",
    [
        ("logo", "logo.png", b"GIF89a....", "not a PNG"),
        ("logo", "logo.svg", b"<html><svg></svg></html>", "not an SVG"),
        ("logo", "logo.svg", b'<svg onload="alert(1)"></svg>', "scripts"),
        ("logo", "logo.svg", b"<svg><script>alert(1)</script></svg>", "scripts"),
        ("logo", "logo.bmp", b"BM", "not a valid name"),
        ("favicon-ico", "favicon.ico", png(), "not a ICO"),
        ("i18n", "pl.json", b"{bad json", "invalid JSON"),
        ("i18n", "pl.json", b'{"a": 1}', "key"),
        ("i18n", "xx.json", b'{"a": "b"}', "unknown language"),
        ("privacy", "privacy.xx.html", b"<p>x</p>", "unknown language"),
        ("ui-config", "config.yml", b"- a\n- b\n", "mapping"),
        ("ui-config", "config.yml", b"a: [", "invalid YAML"),
        ("licence", "default.license", b"\xff\xfe\x00", "not UTF-8"),
        ("licence", "default.license", b"", "empty"),
        ("css", "custom.css", b"x" * (1024 * 1024 + 1), "too large"),
    ],
)
def test_check_content_rejects(slot, name, data, error):
    result = check_content(SLOTS_BY_ID[slot], name, data, LANGS)
    assert not result.ok
    assert error in "; ".join(result.errors)


def test_check_content_accepts_and_warns():
    assert check_content(SLOTS_BY_ID["logo"], "logo.svg", SVG, LANGS).ok
    result = check_content(SLOTS_BY_ID["logo"], "logo.png", png(300, 100), LANGS)
    assert result.ok and result.info == "300x100 px"
    result = check_content(
        SLOTS_BY_ID["banner"],
        "banner.webp",
        b"RIFF\x00\x00\x00\x00WEBPVP8 " + b"\x00" * 10 + struct.pack("<HH", 800, 300),
        LANGS,
    )
    assert result.ok and "2000 px" in result.warnings[0]
    result = check_content(SLOTS_BY_ID["licence-lang"], "default_en.license", b"<p>Licence</p>", LANGS)
    assert result.ok and "plain text" in result.warnings[0]
    # Java locale form and an unknown language are only warnings for licences
    assert check_content(SLOTS_BY_ID["licence-lang"], "default_pt_BR.license", b"x", LANGS).warnings == []
    assert check_content(SLOTS_BY_ID["licence-lang"], "default_xx.license", b"x", LANGS).ok
    result = check_content(
        SLOTS_BY_ID["privacy"], "privacy.pl.html", b"<p>[Institution name]</p><script>x</script>", LANGS
    )
    assert result.ok and len(result.warnings) == 2
    assert check_content(SLOTS_BY_ID["i18n"], "pt-BR.json", '{"a": "ã"}'.encode(), LANGS).info == "1 translation(s)"
    assert check_content(SLOTS_BY_ID["ui-config"], "config.yml", b"# only comments\n", LANGS).ok


@pytest.mark.parametrize(
    "slot,name",
    [
        ("logo", "../logo.png"),
        ("logo", "logo.png/../../x.png"),
        ("i18n", "../../.env"),
        ("css", "../evil.css"),
        ("css", ".hidden.css"),
        ("css", "a/b.css"),
        ("privacy", "privacy.pl.html.example"),
        ("ui-config", "config.yaml"),
    ],
)
def test_resolve_rejects_paths(tmp_path, slot, name):
    site = SiteDir(tmp_path / "site")
    with pytest.raises(SiteError):
        site.resolve(SLOTS_BY_ID[slot], name)


def test_resolve_rejects_symlinks(tmp_path):
    root = tmp_path / "site"
    (root / "branding").mkdir(parents=True)
    (tmp_path / "secret").write_text("x")
    (root / "branding" / "logo.png").symlink_to(tmp_path / "secret")
    (root / "css").symlink_to(tmp_path)
    site = SiteDir(root)
    with pytest.raises(SiteError, match="symbolic link"):
        site.resolve(SLOTS_BY_ID["logo"], "logo.png")
    with pytest.raises(SiteError, match="plain directory"):
        site.resolve(SLOTS_BY_ID["css"], "custom.css")
    assert site.slot_files(SLOTS_BY_ID["logo"]) == []


def test_write_remove_backup(tmp_path):
    root = tmp_path / "site"
    site = SiteDir(root, backup_dir=tmp_path / "backup")
    logo = SLOTS_BY_ID["logo"]
    assert site.write(logo, "logo.svg", SVG, LANGS).ok
    assert stat.S_IMODE(os.stat(root / "branding" / "logo.svg").st_mode) == 0o644
    # another format replaces the logo; the old file is backed up
    assert site.write(logo, "logo.png", png(), LANGS).ok
    assert [f.name for f in site.slot_files(logo)] == ["logo.png"]
    assert (tmp_path / "backup" / "branding" / "logo.svg").read_bytes() == SVG
    # invalid content: nothing written
    assert not site.write(logo, "logo.png", b"junk", LANGS).ok
    assert (root / "branding" / "logo.png").read_bytes() == png()
    assert site.remove(logo, "logo.png")
    assert not site.remove(logo, "logo.png")
    assert site.changes == {"branding/logo.svg": "removed", "branding/logo.png": "removed"}
    assert site.services_to_restart() == ["frontend"]
    site.write(SLOTS_BY_ID["licence"], "default.license", b"Licence text\n", LANGS)
    assert site.services_to_restart() == ["backend", "cron", "frontend"]
    assert not list(root.glob("**/.upload.*"))


def test_find_and_templates(tmp_path):
    example = tmp_path / "site.example" / "texts"
    example.mkdir(parents=True)
    (example / "privacy.pl.html.example").write_text("<p>[Name]</p>")
    root = tmp_path / "site"
    site = SiteDir(root, example_dir=tmp_path / "site.example")
    privacy = SLOTS_BY_ID["privacy"]
    assert site.template(privacy, "privacy.pl.html") == "<p>[Name]</p>"
    assert site.templates(privacy) == {"privacy.pl.html": "<p>[Name]</p>"}
    site.write(privacy, "privacy.pl.html", b"<p>Hello</p>", LANGS)
    assert site.find("texts/privacy.pl.html").slot is privacy
    assert site.find("texts/privacy.en.html") is None
    assert site.find("../.env") is None


def test_site_root(tmp_path):
    assert site_root(tmp_path, None) == tmp_path / "site"
    assert site_root(tmp_path, "./custom") == tmp_path / "custom"
    assert site_root(tmp_path, "/srv/site") == Path("/srv/site")
    assert site_root(tmp_path, "/srv/site", tmp_path / "mounted") == tmp_path / "mounted"


def test_pg_local(tmp_path):
    assert check("POSTGRESQL_CONF_shared_buffers=2GB\n# comment\n\n") == []
    assert "not POSTGRESQL_CONF_" in check("OTHER=1\n")[0]
    assert "expected" in check("just text\n")[0]
    pg = PgLocal(tmp_path)
    assert not pg.available
    (tmp_path / "postgres").mkdir()
    assert pg.write("POSTGRESQL_CONF_work_mem=64MB") == []
    assert pg.read() == "POSTGRESQL_CONF_work_mem=64MB\n"
    assert stat.S_IMODE(os.stat(pg.path).st_mode) == 0o600
    assert pg.changed
