from pathlib import Path

import pytest

from dspace_configurator.core.catalog import Catalog, build_catalog

FIXTURES = Path(__file__).parent / "fixtures"
REPO = Path(__file__).resolve().parents[3]  # images/configurator/tests -> repository root

COMPOSE = """
x-dspace-env: &dspace-env
  dspace__P__dir: /dspace
  dspace__P__server__P__url: ${DSPACE_PUBLIC_URL:?set DSPACE_PUBLIC_URL in .env}/server
  db__P__password: ${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD in .env}
  TZ: ${TZ:-Europe/Warsaw}

services:
  db:
    image: postgres:${POSTGRES_VERSION:-17}
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    env_file:
      - path: postgres/postgresql.env
        required: false
  backend:
    image: backend
    env_file: [.env]
    environment:
      <<: *dspace-env
      JAVA_OPTS: ${BACKEND_JAVA_OPTS:--Xmx2g}
  frontend:
    image: frontend
    env_file: [.env]
    environment:
      DSPACE_UI_PORT: "4000"
      UI_INSTANCES: ${UI_INSTANCES:-2}
  cron:
    image: cron
    env_file: [.env]
    environment:
      <<: *dspace-env
      CRONICLE_secret_key: ${CRON_SECRET_KEY:?set it}
    ports:
      - "127.0.0.1:${CRON_PORT:-3012}:3012"
  mcp:
    image: mcp
    environment:
      MCP_PUBLIC_URL: ${MCP_PUBLIC_URL:-${DSPACE_PUBLIC_URL}/mcp}
  proxy:
    image: caddy
    environment:
      CADDY_SITE_ADDRESS: ${CADDY_SITE_ADDRESS:-${DSPACE_PUBLIC_URL}}
    ports:
      - "${HTTP_PORT:-80}:80"
  configurator:
    image: configurator
    profiles: [tools]
"""

ENV_EXAMPLE = """\
# Site configuration.

# --- Site -------------------------------------------------------------------
# Public address of the repository.
DSPACE_PUBLIC_URL=https://repo.example.edu.pl
dspace__P__name=Repozytorium
TZ=Europe/Warsaw

# --- Secrets ----------------------------------------------------------------
POSTGRES_PASSWORD=
CRON_SECRET_KEY=

# --- Proxy / ports ----------------------------------------------------------
# HTTP_PORT=80
# Local test without a domain:
#   DSPACE_PUBLIC_URL=http://localhost:8088
#   HTTP_PORT=8088
# CRON_PORT=3012                 # Cronicle panel, bound to 127.0.0.1 only

# --- UI languages -------------------------------------------------------------
UI_LANGUAGES=pl,en
# UI_DEFAULT_LANGUAGE=pl

# --- Mail -------------------------------------------------------------------
# mail__P__server=smtp.example.com

# --- Any other backend setting ----------------------------------------------
# handle__P__prefix=123456789

# --- Any UI setting ---------------------------------------------------------
# DSPACE_UI_SSL=false
"""


@pytest.fixture(scope="session")
def catalog() -> Catalog:
    data = build_catalog(
        FIXTURES / "config", FIXTURES / "ui" / "config.example.yml", "10.1", "0.1.0", FIXTURES / "ui" / "defaults.json"
    )
    return Catalog(data)


@pytest.fixture
def project(tmp_path) -> Path:
    (tmp_path / "docker-compose.yml").write_text(COMPOSE)
    (tmp_path / ".env.example").write_text(ENV_EXAMPLE)
    env = ENV_EXAMPLE.replace("POSTGRES_PASSWORD=", "POSTGRES_PASSWORD=secret").replace(
        "CRON_SECRET_KEY=", "CRON_SECRET_KEY=s3cr3t"
    )
    (tmp_path / ".env").write_text(env)
    (tmp_path / ".env").chmod(0o600)
    return tmp_path
