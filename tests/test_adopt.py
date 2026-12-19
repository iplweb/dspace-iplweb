"""Tests of scripts/adopt.py that need no database, Solr or Docker.

python3 -m unittest discover -s tests
"""

import contextlib
import io
import json
import os
import re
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


HANDLE_CONFIG_DCT = """{
  "hdl_http_config" = {
    "bind_address" = "192.0.2.10"
    "bind_port" = "8010"
  }

  "hdl_tcp_config" = {
    "bind_address" = "192.0.2.10"
    "bind_port" = "2641"
  }

  "server_config" = {
    "storage_type" = "CUSTOM"
    "storage_class" = "org.dspace.handle.HandlePlugin"
    "server_admins" = (
      "300:0.NA/12345"
    )

  }

}
"""


class HandleServerTest(unittest.TestCase):
    def test_parse_handle_config(self):
        self.assertEqual(
            adopt.parse_handle_config(HANDLE_CONFIG_DCT),
            {
                "tcp_port": "2641",
                "http_port": "8010",
                "bind_address": "192.0.2.10",
                "storage_class": "org.dspace.handle.HandlePlugin",
            },
        )

    def test_handle_settings(self):
        self.assertEqual(adopt.handle_settings({"server_dir": None, "running": True}), [])
        conf = adopt.parse_handle_config(HANDLE_CONFIG_DCT)
        settings = adopt.handle_settings({"server_dir": "/dspace/handle-server", "running": True, "config": conf})
        self.assertEqual(
            [(k, v) for k, v, _ in settings], [("HANDLE_SERVER_ENABLED", "1"), ("HANDLE_HTTP_PORT", "8010")]
        )
        settings = adopt.handle_settings({"server_dir": "/dspace/handle-server", "running": False, "config": {}})
        self.assertEqual([(k, v) for k, v, _ in settings], [("HANDLE_SERVER_ENABLED", "0")])
        # set up for a real prefix but down when the report is made (e.g. an update moved
        # [dspace] away and the old server stopped): still enabled, with a warning
        down = {"server_dir": "/dspace/handle-server", "running": False, "config": conf, "prefix": "11199"}
        settings = adopt.handle_settings(down)
        self.assertEqual(settings[0][:2], ("HANDLE_SERVER_ENABLED", "1"))
        self.assertIn("NOT running", settings[0][2])
        settings = adopt.handle_settings(dict(down, prefix="123456789"))
        self.assertEqual(settings[0][:2], ("HANDLE_SERVER_ENABLED", "0"))

    def test_propose_copies_running_handle_server(self):
        with tempfile.TemporaryDirectory() as root:
            write(
                root,
                "/srv/ds/config/dspace.cfg",
                "dspace.dir = /srv/ds\ndspace.server.url = https://r.example.test/server\n"
                "dspace.ui.url = https://r.example.test\ndb.url = jdbc:postgresql://127.0.0.1:1/dspace\n"
                "solr.server = http://127.0.0.1:1/solr\nhandle.prefix = 12345\n",
            )
            write(root, "/srv/ds/lib/dspace-api-8.1.jar")
            write(root, "/srv/ds/config/submission-forms.xml", "<input-forms/>")
            write(root, "/srv/ds/handle-server/config.dct", HANDLE_CONFIG_DCT)
            write(root, "/srv/ds/handle-server/privkey.bin", "key")
            write(root, "/srv/ds/handle-server/logs/error.log-202601", "old log")
            write(root, "/etc/passwd", "root:x:0:0::/root:/bin/sh\ndspace:x:1001:1001::/home/dspace:/bin/sh\n")
            proc = os.path.join(root, "fakeproc")
            write(proc, "/4242/cmdline", "java\0-Xmx256m\0net.handle.server.Main\0/srv/ds/handle-server\0")
            write(proc, "/4242/status", "Name:\tjava\nUid:\t1001\t1001\t1001\t1001\n")
            out = os.path.join(root, "proposal")
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(io.StringIO()):
                code = adopt.main(
                    ["propose", "--root", root, "--proc", proc, "--dspace-dir", "/srv/ds", "--offline", "--out", out]
                )
            self.assertEqual(code, 0, buf.getvalue())
            with open(os.path.join(out, ".env"), encoding="utf-8") as fh:
                env = fh.read()
            self.assertIn("\nHANDLE_SERVER_ENABLED=1\n", env)
            # an adopted site keeps the Angular UI it had
            self.assertEqual(re.findall(r"(?m)^FRONTEND=.*$", env), ["FRONTEND=angular"])
            # and upstream's subject vocabulary (docs/site.md#subject-vocabulary)
            self.assertEqual(re.findall(r"(?m)^SUBJECT_VOCABULARY=.*$", env), ["SUBJECT_VOCABULARY=srsc"])
            self.assertIn("\nHANDLE_HTTP_PORT=8010\n", env)
            self.assertNotIn("\nHANDLE_PORT=", env)
            self.assertTrue(os.path.isfile(os.path.join(out, "handle-server", "privkey.bin")))
            self.assertFalse(os.path.exists(os.path.join(out, "handle-server", "logs")))
            self.assertIn("HANDLE_SERVER_ENABLED=1: the old one was running", buf.getvalue())
            forms = os.path.join(out, "site", "dspace-config", "submission-forms.xml")
            self.assertFalse(os.path.exists(forms))
            self.assertTrue(os.path.isfile(forms + ".example"))
            self.assertIn("customised submission forms are NOT enabled", buf.getvalue())
            self.assertIn("mv site/dspace-config/submission-forms.xml.example", buf.getvalue())


    def test_stopped_handle_server_with_a_unit(self):
        with tempfile.TemporaryDirectory() as root:
            write(
                root,
                "/srv/ds/config/dspace.cfg",
                "dspace.dir = /srv/ds\ndspace.server.url = https://r.example.test/server\n"
                "dspace.ui.url = https://r.example.test\ndb.url = jdbc:postgresql://127.0.0.1:1/dspace\n"
                "solr.server = http://127.0.0.1:1/solr\nhandle.prefix = 12345\n",
            )
            write(root, "/srv/ds/lib/dspace-api-8.1.jar")
            write(root, "/srv/ds/handle-server/config.dct", HANDLE_CONFIG_DCT)
            write(
                root,
                "/etc/systemd/system/handle-server.service",
                "[Service]\nUser=dspace\nExecStart=/usr/local/sbin/dspace-handle-server\nRestart=always\n",
            )
            write(root, "/etc/passwd", "root:x:0:0::/root:/bin/sh\n")
            proc = os.path.join(root, "fakeproc")
            os.makedirs(proc)
            out = os.path.join(root, "proposal")
            report = os.path.join(root, "discovery.json")
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(io.StringIO()):
                code = adopt.main(
                    ["propose", "--root", root, "--proc", proc, "--dspace-dir", "/srv/ds", "--offline", "--out", out]
                )
                adopt.main(["report", "--root", root, "--proc", proc, "--dspace-dir", "/srv/ds", "--offline",
                            "--json", report])
            self.assertEqual(code, 0, buf.getvalue())
            with open(os.path.join(out, ".env"), encoding="utf-8") as fh:
                self.assertIn("\nHANDLE_SERVER_ENABLED=1\n", fh.read())
            self.assertIn("is not running now: HANDLE_SERVER_ENABLED=1", buf.getvalue())
            with open(report, encoding="utf-8") as fh:
                services = json.load(fh)["services"]
            handle = [s for s in services["stop_commands"] if s["what"] == "handle server"]
            # disabled as well: at the next boot it would take port 2641 from the stack
            self.assertEqual([s["command"] for s in handle], ["systemctl disable --now handle-server.service"])
            self.assertIn("systemctl enable --now handle-server.service", services["start_commands"])


class SiteFilesTest(unittest.TestCase):
    def test_submission_forms_are_not_enabled(self):
        for rel in ("submission-forms.xml", "item-submission.xml"):
            dest, active, note = adopt.site_config_destination(rel)
            self.assertEqual(dest, os.path.join("dspace-config", rel + ".example"))
            self.assertFalse(active)
            self.assertIn("backend then does not start", note)
        self.assertEqual(
            adopt.site_config_destination("emails/register")[:2],
            (os.path.join("dspace-config", "emails/register"), True),
        )
        self.assertEqual(
            adopt.site_config_destination("default.license")[:2], (os.path.join("license", "default.license"), True)
        )
        self.assertFalse(adopt.site_config_destination("spring/api/core-services.xml")[1])


class StatisticsExportTest(unittest.TestCase):
    HEADER = "uid,time,ip,type,id\n"

    def csv(self, root, name, uids):
        lines = ['{},2024-05-0{}T10:00:00Z,"10.0.0.1",2,"a\nb"\n'.format(u, i % 9 + 1) for i, u in enumerate(uids)]
        return write(root, name, self.HEADER + "".join(lines))

    def test_overlapping_yearly_cores_counted_once(self):
        with tempfile.TemporaryDirectory() as root:
            written = {
                "statistics": [self.csv(root, "statistics_export_2026-01.csv", ["n1", "n2"])],
                "statistics-2024": [self.csv(root, "statistics_export_2024-05_2024.csv", ["a", "b", "c"])],
                # the 2025 core also holds the 2024 events (same uid), as at WSB-NLU
                "statistics-2025": [
                    self.csv(root, "statistics_export_2024-05_2025.csv", ["a", "b", "c"]),
                    self.csv(root, "statistics_export_2025-02_2025_0000.csv", ["d"]),
                ],
            }
            s = adopt.summarize_statistics_export(written)
            # multi-line values ("a\nb") count as one row
            self.assertEqual(s["rows"], {"statistics": 2, "statistics-2024": 3, "statistics-2025": 4})
            self.assertEqual(s["unique_events"], 6)

    def test_short_cores(self):
        summary = {"rows": {"statistics": 0, "statistics-2024": 3}, "unique_events": 3}
        old = {"statistics": 7073528, "statistics-2024": 3, "authority": None}
        self.assertEqual(
            adopt.short_statistics_cores(["statistics", "statistics-2024", "authority"], old, summary), ["statistics"]
        )

    def test_empty_file(self):
        with tempfile.TemporaryDirectory() as root:
            self.assertEqual(adopt.csv_rows(write(root, "x.csv", ""), "uid"), (0, []))


if __name__ == "__main__":
    unittest.main()
