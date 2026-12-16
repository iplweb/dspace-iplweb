"""Google Search Console ownership file answered by the proxy (proxy/Caddyfile).

GOOGLE_SITE_VERIFICATION holds the file name Google gives (google<hex>.html);
Caddy answers exactly that path with "google-site-verification: <name>".
Other names, and every name when the setting is empty, are not answered by it.

The live test runs Caddy (docker.io/caddy:2) with the real Caddyfile and no
interface behind it; it is skipped without docker.

python3 -m unittest discover -s tests
"""

import os
import subprocess
import time
import unittest
import urllib.error
import urllib.request

from test_proxy_robots import REPO, docker_available, free_port, read

NAME = "google0123456789abcdef.html"


class CaddyfileTest(unittest.TestCase):
    def test_route_before_the_interface(self):
        text = read("proxy/Caddyfile")
        self.assertIn("handle @google_site_verification {", text)
        self.assertLess(text.index("handle @google_site_verification {"), text.index("handle /server* {"))

    def test_compose_passes_the_setting(self):
        text = read("docker-compose.yml")
        proxy = text[text.index("\n  proxy:\n"):text.index("- caddy_data:/data")]
        self.assertIn("GOOGLE_SITE_VERIFICATION: ${GOOGLE_SITE_VERIFICATION:-}", proxy)


@unittest.skipUnless(docker_available(), "docker is not available")
class CaddyLiveTest(unittest.TestCase):
    def start(self, value):
        port = free_port()
        url = "http://localhost:{}".format(port)
        name = "dspace-iplweb-test-gsv-{}".format(port)
        run = subprocess.run(
            [
                "docker", "run", "-d", "--rm", "--name", name,
                "-p", "127.0.0.1:{}:80".format(port),
                "-e", "CADDY_SITE_ADDRESS=:80", "-e", "DSPACE_PUBLIC_URL={}".format(url),
                "-e", "GOOGLE_SITE_VERIFICATION={}".format(value),
                "-v", "{}:/etc/caddy/Caddyfile:ro".format(os.path.join(REPO, "proxy", "Caddyfile")),
                "-v", "{}:/srv/maintenance:ro".format(os.path.join(REPO, "proxy", "maintenance")),
                "docker.io/caddy:2",
            ],
            capture_output=True, text=True, timeout=300,
        )
        self.assertEqual(run.returncode, 0, run.stderr)
        self.addCleanup(subprocess.run, ["docker", "stop", name], capture_output=True, timeout=60)
        deadline = time.monotonic() + 30
        while True:
            try:
                with urllib.request.urlopen(url + "/robots.txt", timeout=2):
                    return url
            except (urllib.error.URLError, ConnectionError, TimeoutError):  # Caddy still starting
                if time.monotonic() > deadline:
                    raise

    def status(self, url):
        try:
            with urllib.request.urlopen(url, timeout=10) as r:
                return r.status, r.read().decode()
        except urllib.error.HTTPError as error:
            error.close()
            return error.code, None

    def test_answers_the_configured_name(self):
        url = self.start(NAME)
        self.assertEqual(self.status(url + "/" + NAME), (200, "google-site-verification: " + NAME))
        # any other name goes on to the (absent) interface
        self.assertEqual(self.status(url + "/google00000000000000ff.html")[0], 503)

    def test_nothing_answered_when_empty(self):
        url = self.start("")
        self.assertEqual(self.status(url + "/" + NAME)[0], 503)
        self.assertEqual(self.status(url + "/google.html")[0], 503)


if __name__ == "__main__":
    unittest.main()
