"""FRONTEND (angular | plain): exactly one web interface runs (docs/frontend.md).

docker-compose.yml extends "angular-${FRONTEND}" / "plain-${FRONTEND}" from
frontend-choice.yml for the replica counts; Caddy proxies to the network alias
"ui", which both frontends carry. The compose checks run "docker compose config"
and are skipped without Docker.

python3 -m unittest discover -s tests
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# What the required variables need (as in CI); everything else from the compose defaults.
BASE_ENV = {
    "DSPACE_PUBLIC_URL": "https://repo.example.org",
    "POSTGRES_PASSWORD": "x",
    "CRON_SECRET_KEY": "x",
    "MCP_SECRET_KEY": "x",
}
OVERLAYS = {
    "": ["docker-compose.yml"],
    "behind-proxy": ["docker-compose.yml", "docker-compose.behind-proxy.yml"],
    "adopt": ["docker-compose.yml", "docker-compose.adopt.yml"],
    "behind-proxy+adopt": ["docker-compose.yml", "docker-compose.behind-proxy.yml", "docker-compose.adopt.yml"],
}


def read(name):
    with open(os.path.join(REPO, name), encoding="utf-8") as fh:
        return fh.read()


def compose_available():
    if shutil.which("docker") is None:
        return False
    try:
        result = subprocess.run(["docker", "compose", "version"], capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


class FilesTest(unittest.TestCase):
    def test_new_installation_gets_plain(self):
        self.assertRegex(read(".env.example"), r"(?m)^FRONTEND=plain$")

    def test_choice_table_is_complete(self):
        text = read("frontend-choice.yml")
        for service in ("angular", "plain"):
            for chosen in ("angular", "plain"):
                replicas = "1" if service == chosen else "0"
                self.assertRegex(text, r"(?m)^  {}-{}:\n    deploy: {{replicas: {}}}$".format(service, chosen, replicas))

    def test_compose_defaults_to_angular(self):
        text = read("docker-compose.yml")
        self.assertIn("service: angular-${FRONTEND:-angular}", text)
        self.assertIn("service: plain-${FRONTEND:-angular}", text)

    def test_caddy_proxies_to_the_ui_alias(self):
        text = read("proxy/Caddyfile")
        self.assertNotIn("frontend:4000", text)
        self.assertEqual(len(re.findall(r"reverse_proxy ui:4000\b", text)), 2)
        for path in ("/server*", "/cronicle/*", "@mcp"):
            self.assertIn("handle {} {{".format(path), text)


@unittest.skipUnless(compose_available(), "docker compose is not available")
class ComposeConfigTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp)
        # Isolated from the project's own .env and the caller's COMPOSE_* variables. The
        # services read `env_file: [.env]`, which must exist: the compose files and the
        # choice table are copied next to an empty .env (a fresh checkout or CI has none).
        for name in {n for files in OVERLAYS.values() for n in files} | {"frontend-choice.yml"}:
            shutil.copy(os.path.join(REPO, name), self.tmp)
        self.env_file = os.path.join(self.tmp, ".env")
        with open(self.env_file, "w", encoding="utf-8") as fh:
            fh.write("")

    def config(self, files, **variables):
        env = {k: v for k, v in os.environ.items() if not k.startswith("COMPOSE_") and k not in ("FRONTEND",)}
        env.update(BASE_ENV, UPSTREAM_PROXY_NETWORK="ci", ASSETSTORE_DIR="/srv/assetstore")
        env.update(variables)
        args = ["docker", "compose", "--project-directory", self.tmp, "--env-file", self.env_file]
        for name in files:
            args += ["-f", os.path.join(self.tmp, name)]
        return subprocess.run(
            args + ["config", "--format", "json"], capture_output=True, text=True, env=env, timeout=120
        )

    def replicas(self, files, **variables):
        result = self.config(files, **variables)
        self.assertEqual(result.returncode, 0, result.stderr)
        services = json.loads(result.stdout)["services"]
        return {name: services[name]["deploy"]["replicas"] for name in ("frontend", "plain")}, services

    def test_one_frontend_runs(self):
        cases = {None: ("frontend", "plain"), "angular": ("frontend", "plain"), "plain": ("plain", "frontend")}
        for overlay, files in OVERLAYS.items():
            for value, (runs, stopped) in cases.items():
                variables = {} if value is None else {"FRONTEND": value}
                with self.subTest(overlay=overlay, frontend=value):
                    replicas, services = self.replicas(files, **variables)
                    self.assertEqual(replicas, {runs: 1, stopped: 0})
                    for name in ("frontend", "plain"):
                        self.assertEqual(services[name]["networks"]["dspacenet"]["aliases"], ["ui"])

    def test_statistics_solr_can_be_switched_off(self):
        _, services = self.replicas(OVERLAYS[""], FRONTEND="plain", STATISTICS_SOLR="")
        self.assertEqual(services["plain"]["environment"]["STATISTICS_SOLR"], "")

    def test_empty_value_is_angular(self):
        replicas, _ = self.replicas(OVERLAYS[""], FRONTEND="")
        self.assertEqual(replicas, {"frontend": 1, "plain": 0})

    def test_unknown_value_fails(self):
        result = self.config(OVERLAYS[""], FRONTEND="react")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("frontend-choice.yml", result.stderr)

    def test_plain_settings_mapped(self):
        _, services = self.replicas(
            OVERLAYS[""],
            FRONTEND="plain",
            dspace__P__name="Repo",
            UI_LANGUAGES="pl,en",
            DSPACE_SEARCH_QUICKSEARCH_ENABLED="false",
            UI_INSTANCES="3",
            BPP_URL="https://bpp.example.org",
        )
        env = services["plain"]["environment"]
        self.assertEqual(env["BPP_URL"], "https://bpp.example.org")
        self.assertEqual(env["REST"], "http://backend:8080/server")
        self.assertEqual(env["PUBLIC_REST"], "https://repo.example.org/server")
        self.assertEqual(env["PUBLIC_URL"], "https://repo.example.org")
        self.assertEqual(env["PORT"], "4000")
        self.assertEqual(env["SITE_NAME"], "Repo")
        self.assertEqual(env["SITE_DIR"], "/site")
        self.assertEqual(env["THEME"], "iplweb")
        self.assertIn("iplweb-quick-search", env["PLUGINS"].split(","))
        self.assertEqual(env["QUICK_SEARCH"], "false")
        self.assertEqual(env["WORKERS"], "3")
        self.assertEqual(env["UI_LANGUAGES"], "pl,en")
        # The stack's Solr for the repository's countries and cities on /statistics.
        self.assertEqual(env["STATISTICS_SOLR"], "http://solr:8983/solr")
        # Not set in the environment: left out, so plain's own default applies.
        self.assertIsNone(env["INSTANT_NAV"])
        # No secrets of the stack reach plain.
        for key in ("POSTGRES_PASSWORD", "CRON_SECRET_KEY", "MCP_SECRET_KEY"):
            self.assertNotIn(key, env)
        self.assertNotIn("env_file", services["plain"])
        # DSpace's dspace.ui.url stays the public address either way.
        self.assertEqual(services["backend"]["environment"]["dspace__P__ui__P__url"], "https://repo.example.org")

    def test_plain_gets_the_proxy_csp_extras(self):
        # plain sends its own CSP, so the proxy's never applies to its pages.
        _, services = self.replicas(OVERLAYS[""], FRONTEND="plain")
        self.assertEqual(services["plain"]["environment"]["CSP_EXTRA"], "")
        _, services = self.replicas(
            OVERLAYS[""],
            FRONTEND="plain",
            CADDY_CSP_CONNECT_EXTRA="https://glitchtip.example.org",
            CADDY_CSP_STYLE_EXTRA="https://cdn.example.org",
            CADDY_CSP_FRAME_EXTRA="https://www.youtube-nocookie.com https://player.vimeo.com",
            CSP_EXTRA="img-src http://tiles.example.org",
        )
        self.assertEqual(
            services["plain"]["environment"]["CSP_EXTRA"],
            "connect-src https://glitchtip.example.org;"
            "style-src https://cdn.example.org; style-src-elem https://cdn.example.org;"
            "frame-src 'self' https://www.youtube-nocookie.com https://player.vimeo.com;"
            "img-src http://tiles.example.org",
        )


if __name__ == "__main__":
    unittest.main()
