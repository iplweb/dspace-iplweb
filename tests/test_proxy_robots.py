"""robots.txt while the web interface does not answer (proxy/Caddyfile).

robots.txt comes from the web interface (dspace-plain-frontend: the text
administrators edit, dspace.cms.robots). While the interface is down the proxy
answers robots.txt itself with the standard rules, so robots never see a 502
for it; every other request keeps the proxy's own error. The Site field is
registered in iplweb-cms-types.xml.

The live test runs Caddy (docker.io/caddy:2) with the real Caddyfile and no
interface behind it; it is skipped without docker.

python3 -m unittest discover -s tests
"""

import os
import re
import shutil
import socket
import subprocess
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

    def test_site_field_registered(self):
        text = read("images", "backend", "overlay", "dspace", "config", "registries", "iplweb-cms-types.xml")
        self.assertRegex(text, r"<element>cms</element>\s*<qualifier>robots</qualifier>")


@unittest.skipUnless(docker_available(), "docker is not available")
class CaddyLiveTest(unittest.TestCase):
    def setUp(self):
        self.port = free_port()
        self.url = "http://localhost:{}".format(self.port)
        self.name = "dspace-iplweb-test-robots-{}".format(self.port)
        run = subprocess.run(
            [
                "docker", "run", "-d", "--rm", "--name", self.name,
                "-p", "127.0.0.1:{}:80".format(self.port),
                "-e", "CADDY_SITE_ADDRESS=:80", "-e", "DSPACE_PUBLIC_URL={}".format(self.url),
                "-v", "{}:/etc/caddy/Caddyfile:ro".format(os.path.join(REPO, "proxy", "Caddyfile")),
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
            except (urllib.error.URLError, ConnectionError):
                if time.monotonic() > deadline:
                    raise

    def test_robots_answered_while_the_interface_is_down(self):
        with urllib.request.urlopen(self.url + "/robots.txt", timeout=10) as r:
            self.assertEqual(r.status, 200)
            self.assertEqual(r.headers["Content-Type"], "text/plain; charset=utf-8")
            self.assertEqual(r.read().decode(), STANDARD.format(self.url))

    def test_other_pages_keep_the_error(self):
        with self.assertRaises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(self.url + "/", timeout=10)
        error.exception.close()
        self.assertEqual(error.exception.code, 502)


if __name__ == "__main__":
    unittest.main()
