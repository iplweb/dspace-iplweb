# dspace-iplweb

A versioned Docker stack for running [DSpace](https://dspace.org/) in production,
built from upstream release tags.

Upstream DSpace says its published Docker images are "not production ready" and
recommends building your own. This repository builds its own images and releases
the stack as a whole.

## Versioning

One version for the whole stack. Every image of a release carries the same tag:

    <stack version>-dspace<DSpace version>      e.g. 0.1.0-dspace10.1

| Image | Contents |
|---|---|
| `dspace-backend` | REST API (runnable jar), built from `DSpace/DSpace` tag `dspace-<ver>` |
| `dspace-frontend` | Angular UI with SSR, built from `DSpace/dspace-angular` tag `dspace-<ver>` |
| `dspace-solr` | Solr with the configsets of the same DSpace release |
| `dspace-cron` | Cronicle (scheduler with a web UI) on top of the backend image |
| `dspace-mcp` | MCP server for AI clients, acting as the logged-in DSpace user — separate project, [iplweb/dspace-mcp](https://github.com/iplweb/dspace-mcp), image used as published |
| `dspace-configurator` | editor of `.env` and `site/`, in the browser or the terminal; runs on its own with `docker run` (no make needed) or as `make web-configure` / `make configure` (`images/configurator`) |

PostgreSQL (`postgres:17`) and Caddy (`caddy:2`) are used as published.

Rules:
- A pushed tag is never overwritten; any change means a new stack version.
- Bump the major version when the DSpace major changes. DSpace migrates the
  database at startup (Flyway) and does not migrate it back: rolling back after a
  major upgrade means restoring the database backup, not just the old tag.
- `VERSION`, the `DSPACE_VERSION` in the `Makefile` and the tags in
  `docker-compose.yml` change together; `make check-version` verifies it.

## Installation

Every release publishes ready-made images on the GitHub Container Registry,
for `linux/amd64` and `linux/arm64`: `ghcr.io/iplweb/dspace-backend`,
`dspace-frontend`, `dspace-solr`, `dspace-cron` and `dspace-configurator`, tagged
`<version>-dspace<DSpace version>` (also `<version>` and `latest`). Nothing has
to be built:

    git clone https://github.com/iplweb/dspace-iplweb.git && cd dspace-iplweb
    git checkout v0.1.0  # a release tag, see Releases
    make init            # .env with generated secrets, site/ from site.example/
    make pull            # the published images of this release
    make web-configure   # in the browser: DSPACE_PUBLIC_URL, ADMIN_EMAIL, mail, logo,
                         # licence, texts (or: make configure in the terminal, or $EDITOR .env)
    make up
    make create-admin    # asks for the password

The configurator also runs straight from its image, e.g. the terminal version
in an installation directory:

    docker run --rm -it -e TERM --network none --user "$(id -u):$(id -g)" \
        -v "$PWD:/project" ghcr.io/iplweb/dspace-configurator:0.1.0-dspace10.1 tui

`make build` builds all images locally instead (for code changes in `images/`).
Details: [Installation](docs/installation.md); how releases are made:
[Releasing](docs/releasing.md), changes: [CHANGELOG.md](CHANGELOG.md).

The first backend start creates the database schema. It takes a few minutes.

The configurator also runs without make (Linux, macOS, Windows with Docker
Desktop): in the cloned directory,

    docker run --rm -it -p 127.0.0.1:8765:8765 -v "$PWD:/project" ghcr.io/iplweb/dspace-configurator:0.1.0-dspace10.1

(PowerShell: `-v "${PWD}:/project"`, cmd.exe: `-v "%cd%:/project"`), then open
the printed `http://127.0.0.1:8765/?token=…` address. Without a `.env` it
offers to create one (like `make init`); at the end it prints the
`docker compose` commands that apply the changes. See
[Configurator](docs/configurator.md#quick-start-without-make).

Taking over a DSpace 7, 8 or 9 installed the classic way on the same server
(Tomcat, pm2, system Solr and PostgreSQL): `make adopt-report`, `make adopt-propose`,
`make adopt` — see [Taking over an existing DSpace](docs/adopt.md).

## Documentation

In [`docs/`](docs/index.md) (Markdown; `mkdocs serve` with `mkdocs-material`
renders it as a site):

- [Installation](docs/installation.md)
- [Configuration](docs/configuration.md) — how `.env` maps to DSpace (`dspace.name`
  → `dspace__P__name`) and UI (`DSPACE_*`) settings, UI languages
  (`UI_LANGUAGES=pl,en`), mail, running behind another reverse proxy
- [Site content](docs/site.md) — `site/`: logo, favicon, banner, privacy statement,
  end user agreement, deposit licence, translations, extra CSS, DSpace config files;
  applied at container start, no rebuild
- [Configurator](docs/configurator.md) — one `docker run` without make, or
  `make web-configure` (browser: settings, logo, licence, texts) and
  `make configure` (terminal)
- [Database](docs/database.md) — `DB_MEM_LIMIT`, `make db-autotune`
- [Scheduled tasks](docs/cronicle.md) — Cronicle at `<site>/cronicle/` for DSpace
  administrators
- [MCP server](docs/mcp.md) — AI clients acting as the logged-in DSpace user
- [Operations](docs/operations.md) — backup, import of an existing DSpace,
  upgrades, logs
- [Releasing](docs/releasing.md) — tagging a version, CI, published images
- [Taking over an existing DSpace 7/8/9](docs/adopt.md) — `make adopt`: discovery
  and report, `.env`/`site/` proposal, migration with statistics, verification,
  rollback
- [Reference of all DSpace and UI settings](docs/reference/index.md), generated
  from the release (`make config-reference`)

Code-level customisations (a theme, extra Java code) go into `images/*/overlay/`,
which is copied over the upstream source tree before the build, and therefore
into a new stack version. Everything per-installation stays in `.env` and `site/`.

The MCP server is developed in [iplweb/dspace-mcp](https://github.com/iplweb/dspace-mcp);
the stack pins its version (`MCP_VERSION`). The configurator: `images/configurator`
(`uv run pytest`).

## License

BSD-3-Clause, see [LICENSE](LICENSE). DSpace itself is BSD-licensed; this repository
contains only the build and deployment around it. Independent project, not affiliated
with or endorsed by LYRASIS or the DSpace project.
