# site/ — per-installation content

This directory holds content that belongs to one installation rather than to the
images: logo, icons, texts, licence, extra CSS and configuration files. It is
mounted read-only into the frontend, backend and cron containers and applied at
every container start. After changing a file, restart the service:

    docker compose restart frontend          # branding/, css/, i18n/, texts/, ui/
    docker compose restart backend cron      # license/, dspace-config/

`make init` copies `site.example/` to `site/` (git-ignored). Files ending in
`.example` are ignored: copy one to the name without `.example` to use it.
Removing a file and restarting brings back the upstream content.

Active by default: `license/default.license` (a generic Polish deposit licence)
and `license/default_en.license` (its English version). Have them reviewed by
your institution and adapt them before the repository goes live.

The privacy statement, the end user agreement and the deposit licence here are
only the initial texts: a DSpace administrator can replace them in the UI
(*Edit CMS metadata*), and what is saved there wins (docs/site.md).

| Path | What it does | Service |
|---|---|---|
| `branding/logo.{svg,png,jpg,webp,gif}` | header logo (SVG preferred) | frontend |
| `branding/favicon.{svg,ico,png}` | browser icon; PNG also becomes the touch icon | frontend |
| `branding/banner.{jpg,webp}` | home page banner (about 2000 px wide) | frontend |
| `css/*.css` | appended to the theme stylesheet, in name order | frontend |
| `i18n/<lang>.json` | translation overrides, `{"key": "text"}` | frontend |
| `texts/privacy.<lang>.html` | privacy statement (HTML fragment) | frontend |
| `texts/end-user-agreement.<lang>.html` | end user agreement (HTML fragment) | frontend |
| `ui/config.yml` | extra UI configuration (same format as config.yml) | frontend |
| `license/default.license` | deposit licence shown at submission | backend, cron |
| `license/default_<lang>.license` | deposit licence for one UI language | backend, cron |
| `dspace-config/<path>` | replaces `/dspace/config/<path>` (local.cfg, emails/…, submission-forms.xml) | backend, cron |

Full description: `docs/site.md` in the stack repository.
