"""The proxy while the web interface does not answer (proxy/Caddyfile).

robots.txt comes from the web interface (dspace-plain-frontend: the text
administrators edit, dspace.cms.robots). While the interface is down the proxy
answers robots.txt itself with the standard rules, so robots never see a 502
for it. Pages of the interface get the "temporarily unavailable" page
(proxy/maintenance/maintenance.html, or site/maintenance.html) with 503 and
Retry-After; the REST API, /mcp, /cronicle and non-GET requests keep the
proxy's own error. The Site field is registered in iplweb-cms-types.xml.

The live test runs Caddy (docker.io/caddy:2) with the real Caddyfile and no
interface behind it; it is skipped without docker.

python3 -m unittest discover -s tests
"""

import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

STANDARD = (
    "User-agent: *\nDisallow: /search\nDisallow: /_plain/\nDisallow: /statistics/\n\n"
    "Sitemap: {}/server/sitemaps/sitemap_index.xml\n"
)


def read(*parts):
    with open(os.path.join(REPO, *parts), encoding="utf-8") as fh:
        return fh.read()


def docker_available():
    if not shutil.which("docker"):
        return False
    return subprocess.run(["docker", "info"], capture_output=True, timeout=30).returncode == 0


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class CaddyfileTest(unittest.TestCase):
    def test_fallback_only_for_robots_on_gateway_errors(self):
        text = read("proxy/Caddyfile")
        block = re.search(r"(?ms)^\thandle_errors 502 503 504 \{\n(.*?)^\t\}\n", text)
        self.assertIsNotNone(block, "handle_errors 502 503 504 in the site block")
        self.assertIn("@robots_fallback path /robots.txt", block.group(1))
        self.assertIn(STANDARD.format("{$DSPACE_PUBLIC_URL}"), block.group(1))

    def test_same_rules_as_the_plain_frontend(self):
        # dspace-plain-frontend's standardRobotsTxt (src/layout/index.mjs)
        self.assertIn(STANDARD.format("{$DSPACE_PUBLIC_URL}"), read("proxy/Caddyfile"))

    def test_maintenance_page_rewrites_to_fixed_files_only(self):
        block = re.search(r"(?ms)^\t\thandle @maintenance_page \{\n(.*?)^\t\t\}\n", read("proxy/Caddyfile"))
        self.assertIsNotNone(block, "handle @maintenance_page in handle_errors")
        # every file_server is preceded by a rewrite to one fixed file, so no
        # request path is looked up on the disk (site/ holds configuration)
        self.assertEqual(block.group(1).count("rewrite * /maintenance.html"), 2)
        self.assertEqual(block.group(1).count("file_server"), 2)

    def test_proxy_mounts_the_pages(self):
        text = read("docker-compose.yml")
        proxy = text[text.index("\n  proxy:\n"):text.index("- caddy_data:/data")]
        self.assertIn("- ./proxy/maintenance:/srv/maintenance:ro", proxy)
        self.assertIn("- ${SITE_DIR:-./site}:/site:ro", proxy)

    def test_site_field_registered(self):
        text = read("images", "backend", "overlay", "dspace", "config", "registries", "iplweb-cms-types.xml")
        self.assertRegex(text, r"<element>cms</element>\s*<qualifier>robots</qualifier>")


@unittest.skipUnless(docker_available(), "docker is not available")
class CaddyLiveTest(unittest.TestCase):
    def setUp(self):
        self.port = free_port()
        self.url = "http://localhost:{}".format(self.port)
        self.name = "dspace-iplweb-test-robots-{}".format(self.port)
        self.site = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.site)
        run = subprocess.run(
            [
                "docker", "run", "-d", "--rm", "--name", self.name,
                "-p", "127.0.0.1:{}:80".format(self.port),
                "-e", "CADDY_SITE_ADDRESS=:80", "-e", "DSPACE_PUBLIC_URL={}".format(self.url),
                "-v", "{}:/etc/caddy/Caddyfile:ro".format(os.path.join(REPO, "proxy", "Caddyfile")),
                "-v", "{}:/srv/maintenance:ro".format(os.path.join(REPO, "proxy", "maintenance")),
                "-v", "{}:/site:ro".format(self.site),
                "docker.io/caddy:2",
            ],
            capture_output=True, text=True, timeout=300,
        )
        self.assertEqual(run.returncode, 0, run.stderr)
        self.addCleanup(subprocess.run, ["docker", "stop", self.name], capture_output=True, timeout=60)
        deadline = time.monotonic() + 30
        while True:
            try:
                with urllib.request.urlopen(self.url + "/robots.txt", timeout=2):
                    return
            except (urllib.error.URLError, ConnectionError, TimeoutError):  # Caddy still starting
                if time.monotonic() > deadline:
                    raise

    def test_robots_answered_while_the_interface_is_down(self):
        with urllib.request.urlopen(self.url + "/robots.txt", timeout=10) as r:
            self.assertEqual(r.status, 200)
            self.assertEqual(r.headers["Content-Type"], "text/plain; charset=utf-8")
            self.assertEqual(r.read().decode(), STANDARD.format(self.url))

    def fetch_error(self, path, method="GET"):
        request = urllib.request.Request(self.url + path, method=method)
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(request, timeout=10)
        self.addCleanup(error.exception.close)
        return error.exception

    def test_pages_get_the_maintenance_page(self):
        for path in ("/", "/items/0b6c4c3e-1d2f-4c55-9d1b-2f9f6f1d7a10", "/search?query=x"):
            error = self.fetch_error(path)
            self.assertEqual(error.code, 503, path)
            self.assertEqual(error.headers["Content-Type"], "text/html; charset=utf-8")
            self.assertEqual(error.headers["Retry-After"], "120")
            self.assertEqual(error.headers["Cache-Control"], "no-store")
            self.assertIn("default-src 'self'", error.headers["Content-Security-Policy"])
            self.assertIn("Przepraszamy, repozytorium jest chwilowo niedostępne", error.read().decode())

    def test_site_page_replaces_the_default(self):
        with open(os.path.join(self.site, "maintenance.html"), "w", encoding="utf-8") as fh:
            fh.write("<!DOCTYPE html><p>Own text</p>\n")
        error = self.fetch_error("/")
        self.assertEqual(error.code, 503)
        self.assertEqual(error.read().decode(), "<!DOCTYPE html><p>Own text</p>\n")

    def test_no_request_path_reaches_the_disk(self):
        with open(os.path.join(self.site, "secret.cfg"), "w", encoding="utf-8") as fh:
            fh.write("password=x\n")
        for path in ("/secret.cfg", "/site/secret.cfg", "/maintenance.html"):
            self.assertNotIn("password", self.fetch_error(path).read().decode(), path)

    def test_api_and_other_methods_keep_the_error(self):
        for path in ("/server/api", "/server/oai/request", "/mcp", "/cronicle/", "/.well-known/oauth-authorization-server"):
            self.assertEqual(self.fetch_error(path).code, 502, path)
        self.assertEqual(self.fetch_error("/", method="POST").code, 502)


if __name__ == "__main__":
    unittest.main()
