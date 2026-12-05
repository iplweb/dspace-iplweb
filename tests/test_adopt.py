"""Tests of scripts/adopt.py that need no database, Solr or Docker.

python3 -m unittest discover -s tests
"""

import contextlib
import io
import os
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))
import adopt  # noqa: E402


def write(root, rel, text=""):
    path = os.path.join(root, rel.lstrip("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)
    return path


def run_report(root, *extra):
    out, err = io.StringIO(), io.StringIO()
    json_out = os.path.join(root, "discovery.json")
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = adopt.main(["report", "--root", root, "--offline", "--json", json_out] + list(extra))
    return code, out.getvalue(), err.getvalue()


class PropertiesTest(unittest.TestCase):
    def test_parse(self):
        text = "# comment\n! also\na.b = 1\nc.d=two \\\n  lines\ne : colon\nlist = x\nlist = y\n"
        self.assertEqual(
            adopt.parse_properties(text),
            [("a.b", "1"), ("c.d", "two lines"), ("e", "colon"), ("list", "x"), ("list", "y")],
        )

    def test_config_include_local_and_interpolation(self):
        with tempfile.TemporaryDirectory() as d:
            write(
                d,
                "dspace.cfg",
                "dspace.dir = /dspace\nassetstore.dir = ${dspace.dir}/assetstore\n"
                "include = ${module_dir}/auth.cfg\nname = upstream\n",
            )
            write(d, "modules/auth.cfg", "plugin.seq = A\nplugin.seq = B\n")
            write(d, "local.cfg", "name = Local\nplugin.seq = C\n")
            cfg = adopt.DSpaceConfig(d)
            self.assertEqual(cfg.get("assetstore.dir"), "/dspace/assetstore")
            self.assertEqual(cfg.get("name"), "Local")
            self.assertEqual(cfg.get_list("plugin.seq"), ["C"])
            self.assertEqual(cfg.file_values["modules/auth.cfg"]["plugin.seq"], ["A", "B"])
            self.assertIn("modules/auth.cfg", cfg.files)


class YamlTest(unittest.TestCase):
    def test_ui_config(self):
        text = """
rest:
  ssl: true
  host: repo.example.test   # comment
  port: 443
  nameSpace: /server
defaultLanguage: pl
languages:
  - code: en
    label: English
    active: true
  - code: pl
    label: 'Polski'
    active: true
  - code: de
    active: false
themes:
  - name: mytheme
    extends: dspace
  - name: dspace
"""
        y = adopt.parse_yaml(text)
        self.assertEqual(y["rest"]["host"], "repo.example.test")
        self.assertIs(y["rest"]["ssl"], True)
        self.assertEqual([x["code"] for x in y["languages"] if x["active"]], ["en", "pl"])
        self.assertEqual(y["languages"][1]["label"], "Polski")
        self.assertEqual([t["name"] for t in y["themes"]], ["mytheme", "dspace"])
        self.assertEqual(y["defaultLanguage"], "pl")


class EnvTest(unittest.TestCase):
    def test_set_env_line(self):
        lines = ["A=1", "# B=2", "C=3"]
        adopt.set_env_line(lines, "A", "x$y")
        adopt.set_env_line(lines, "B", "b")
        adopt.set_env_line(lines, "D", "d", comment="new")
        self.assertEqual(lines, ["A=x$$y", "B=b", "C=3", "# new", "D=d"])
        self.assertEqual(
            adopt.cfg_key_to_env("authentication-ldap.provider_url"), "authentication__D__ldap__P__provider_url"
        )

    def test_misc(self):
        self.assertEqual(adopt.asset_path("123456789"), "12/34/56/123456789")
        self.assertEqual(adopt.upstream_version_tag("7.6.0"), "7.6")
        self.assertEqual(adopt.upstream_version_tag("8.2"), "8.2")
        self.assertEqual(
            adopt.parse_jdbc("jdbc:postgresql://db.local:5433/ds?ssl=true"),
            {"host": "db.local", "port": 5433, "name": "ds"},
        )


class DiscoveryTest(unittest.TestCase):
    def test_refuses_dspace_6(self):
        with tempfile.TemporaryDirectory() as root:
            write(
                root,
                "/dspace/config/dspace.cfg",
                "dspace.baseUrl = http://x\ndb.url = jdbc:postgresql://127.0.0.1:1/x\n",
            )
            write(root, "/dspace/lib/dspace-api-6.3.jar")
            os.makedirs(os.path.join(root, "dspace/webapps/xmlui"))
            code, _out, err = run_report(root)
            self.assertEqual(code, 2)
            self.assertIn("Only DSpace 7, 8 and 9", err)

    def test_refuses_dspace_10(self):
        with tempfile.TemporaryDirectory() as root:
            write(root, "/opt/dspace/config/dspace.cfg", "dspace.server.url = http://x/server\n")
            write(root, "/opt/dspace/lib/dspace-api-10.0.jar")
            code, _out, err = run_report(root)
            self.assertEqual(code, 2)
            self.assertIn("make import", err)

    def test_dspace_8_from_tomcat_symlink_and_boot_jar(self):
        with tempfile.TemporaryDirectory() as root:
            write(
                root,
                "/srv/ds/config/dspace.cfg",
                "dspace.server.url = https://r.example.test/server\ndspace.ui.url = https://r.example.test\n"
                "db.url = jdbc:postgresql://127.0.0.1:1/dspace\nsolr.server = http://127.0.0.1:1/solr\n"
                "assetstore.dir = ${dspace.dir}/assetstore\ndspace.dir = /srv/ds\n",
            )
            write(root, "/srv/ds/webapps/server/WEB-INF/classes/application.properties", "dspace.dir=/srv/ds\n")
            os.makedirs(os.path.join(root, "var/lib/tomcat9/webapps"))
            os.symlink("/srv/ds/webapps/server", os.path.join(root, "var/lib/tomcat9/webapps/server"))
            boot = os.path.join(root, "srv/ds/webapps/server-boot.jar")
            with zipfile.ZipFile(boot, "w") as zf:
                zf.writestr("BOOT-INF/lib/dspace-api-8.1.jar", "")
            write(root, "/etc/passwd", "root:x:0:0::/root:/bin/sh\n")
            write(
                root,
                "/var/spool/cron/crontabs/dspace",
                "0 1 * * * /srv/ds/bin/dspace filter-media\n0 2 * * * /srv/ds/bin/dspace curate -t x\n",
            )
            code, out, err = run_report(root)
            self.assertEqual(code, 0, err)
            self.assertIn("DSpace 8.1", out)
            self.assertIn("DSpace directory /srv/ds (webapp /srv/ds/webapps/server)", out)
            self.assertIn("Cannot connect to the old database", out)
            self.assertIn("curate -t x", out)


if __name__ == "__main__":
    unittest.main()
