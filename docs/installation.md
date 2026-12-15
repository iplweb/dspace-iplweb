# Installation

Requirements: a Linux host with Docker (with the Compose plugin) and `make`;
8 GB RAM or more; ports 80 and 443 reachable for a public domain (or see
[behind an existing reverse proxy](configuration.md#behind-an-existing-reverse-proxy-shared-server)).

    git clone https://github.com/iplweb/dspace-iplweb.git
    cd dspace-iplweb
    git checkout <release tag>
    make init            # .env with generated secrets, site/ from site.example/
    make pull            # the published images of this release (or: make build)
    $EDITOR .env         # DSPACE_PUBLIC_URL, ADMIN_EMAIL, mail, UI_LANGUAGES
    make web-configure   # optional: the same in the browser, with descriptions; logo, texts
                         # (make configure: in the terminal)
    make up
    make create-admin    # asks for the password

Each release publishes its images on `ghcr.io/iplweb` for `linux/amd64`
(`dspace-backend`, `dspace-frontend`, `dspace-solr`, `dspace-cron`,
`dspace-configurator`, tagged `<version>-dspace<DSpace version>`, see
[Releasing](releasing.md)). The dspace-plain web interface
(`FRONTEND=plain`, the default of a new `.env`) is published for `linux/amd64`
only as well.

**arm64 hosts** (Ampere, Graviton, Raspberry Pi): releases after 0.4.0 publish
no arm64 images, so `make pull` fails there (*no matching manifest*). Set
`FRONTEND=angular` (`make init` does it on arm64) and build the images on the
host with `make build` instead of `make pull`. 0.4.0 and earlier releases still
have arm64 images on ghcr.io.

`make pull` fetches exactly the tags
`docker-compose.yml` names. `make build` builds them locally instead (needed only
for code changes in `images/`; the frontend build takes several GB of memory).

The first backend start creates the database schema; it takes a few minutes
(`docker compose ps` shows `backend` as `healthy` when done). Then open
`DSPACE_PUBLIC_URL`, log in as the administrator and:

1. adapt `site/` — logo, favicon, licence, privacy statement ([Site content](site.md));
2. edit the home page text: *Edit CMS metadata* → `dspace.cms.home-news`;
3. create the communities and collections;
4. check the scheduled tasks at `DSPACE_PUBLIC_URL/cronicle/` ([Cronicle](cronicle.md));
5. tune PostgreSQL: `docker compose stop db && make db-autotune && docker compose up -d db`
   ([Database](database.md)).

## Local test without a domain

In `.env`:

    DSPACE_PUBLIC_URL=http://localhost:8088
    CADDY_SITE_ADDRESS=:80
    HTTP_PORT=8088
    HTTPS_PORT=8443

## Files of an installation

| Path | Content | In git |
|---|---|---|
| `.env` | settings and secrets (mode 600) | no |
| `site/` | logo, texts, licence, CSS, config files | no |
| `backups/` | `make backup` dumps | no |
| Docker volumes `pgdata`, `assetstore`, `solr_data`, `cronicle_data`, `mcp_data`, `caddy_data`, `sitemaps` | data | — |

`.env`, `site/`, the database and the assetstore are what a backup must contain
(see [Operations](operations.md)).
