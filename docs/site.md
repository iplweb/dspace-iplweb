# Site content (`site/`)

Content that belongs to one installation — logo, icons, texts, the deposit
licence, extra CSS, configuration files — lives in the `site/` directory next to
`docker-compose.yml`, not in the images. It is mounted read-only into the
`frontend`, `backend` and `cron` containers and applied at **every container
start**, so a change needs only a restart:

    docker compose restart frontend          # branding/, css/, i18n/, texts/, ui/
    docker compose restart backend cron      # license/, dspace-config/

`make init` copies `site.example/` (in the repository) to `site/` (git-ignored).
Another location can be set with `SITE_DIR=/path` in `.env`.

Rules common to all files:

- Files ending in `.example` are ignored; copy one to the name without
  `.example` to use it. Dotfiles and `README*` are ignored too.
- Removing a file and restarting brings back the upstream content: the
  containers keep the originals of everything they replace (in
  `/app/.site-orig` and `/dspace/.site-orig`) and restore them first at every start.
- A broken file (invalid JSON, an image whose size cannot be read) is reported in
  the container log (`docker compose logs frontend`, lines starting with `site:`)
  and skipped; the UI still starts.

## Overview

| Path | What it does | Service |
|---|---|---|
| `branding/logo.{svg,png,jpg,jpeg,webp,gif}` | header logo (SVG preferred) | frontend |
| `branding/favicon.{svg,ico,png}` | browser icon; PNG also becomes the touch/Android icon | frontend |
| `branding/banner.{jpg,jpeg,webp}` | home page banner | frontend |
| `css/*.css` | appended to the theme stylesheet, in name order | frontend |
| `i18n/<lang>.json` | translation overrides | frontend |
| `texts/privacy.<lang>.html` | privacy statement | frontend |
| `texts/end-user-agreement.<lang>.html` | end user agreement | frontend |
| `ui/config.yml` | extra UI configuration | frontend |
| `license/default.license` | deposit licence | backend, cron |
| `license/default_<lang>.license` | deposit licence for one language | backend, cron |
| `dspace-config/<path>` | replaces `/dspace/config/<path>` | backend, cron |

## Branding

**Logo** — `branding/logo.svg` (or `.png`, `.jpg`, `.webp`, `.gif`; SVG wins if
several exist) replaces the DSpace logo in the header. Its height is set by the
theme (`--ds-header-logo-height`, 50 px by default; change it in `css/`), the width
follows the aspect ratio. A raster logo is wrapped into an SVG file (the UI refers
to `assets/images/dspace-logo.svg`), so use an image of about 2–3× the displayed
height for sharp rendering on high-density screens.

**Favicon** — any of `favicon.svg`, `favicon.ico`, `favicon.png`:

- `favicon.svg` is what current browsers use. If it is missing, the PNG (or else
  the ICO) is wrapped into `favicon.svg`, so the DSpace icon never stays.
- `favicon.ico` replaces the ICO used by browsers without SVG icons (Safari).
- `favicon.png` (square, 512×512 recommended) also becomes the Apple touch icon
  and the Android icons of the web manifest.

The web manifest's name is set from `dspace__P__name` in `.env`.

**Banner** — `branding/banner.jpg` and/or `banner.webp` replaces the photo behind
the home page news (about 2000×600 px; the same file is used for all screen
widths). If you give only one format, it is served under both names (browsers
recognise the image format from its content). The photo credit under the banner
belongs to the upstream photo; hide it with CSS (see `css/custom.css.example`).

The text over the banner ("home news") is not a file: administrators edit it in
the UI, *Edit CMS metadata* → `dspace.cms.home-news`, per language (as are
`dspace.cms.home-header` and `dspace.cms.footer`).

## CSS

Every `css/*.css` file is appended, in name order, to the stylesheet of every
theme (`*-theme.css`). The server gives the changed stylesheet a new hashed name
at start, so browsers do not keep a stale copy. DSpace 10 and Bootstrap 5 read
most colours and sizes from CSS variables, so simple changes are a few lines in
`:root` — see `css/custom.css.example` and, upstream,
`src/styles/_custom_variables.scss` and
`src/themes/dspace/styles/_theme_css_variable_overrides.scss`.

This is the first step towards a theme editor without rebuilding; anything that
needs different HTML (layout, components) is a theme in
`images/frontend/overlay/` and a new image.

## Translations

`i18n/<lang>.json` is a JSON object of translation keys and texts, merged over
the built-in translations of that language (`pl.json`, `en.json`, ...):

```json
{
  "repository.title": "Repozytorium Instytucji",
  "repository.title.prefix": "Repozytorium Instytucji :: ",
  "info.end-user-agreement.hosting-country": "Polska"
}
```

Keys are those of `src/assets/i18n/en.json5` in dspace-angular. (Polish fixes that
should go to every installation belong in `images/frontend/i18n/pl.overrides.json5`,
applied at build time.)

## Privacy statement and end user agreement

`texts/privacy.<lang>.html` and `texts/end-user-agreement.<lang>.html` are HTML
fragments (paragraphs, headings `<h2>`, lists, links) shown on `/info/privacy`
and `/info/end-user-agreement`. The page heading comes from the translations
`info.privacy.head` / `info.end-user-agreement.head`. Angular removes scripts,
styles and event attributes from them.

- A language without its own file falls back to the file of the default UI
  language (`UI_DEFAULT_LANGUAGE`, else the first of `UI_LANGUAGES`; `en` when
  `UI_LANGUAGES` is unset), if there is one, else to the upstream text.
- End user agreement: text entered by an administrator in the UI (*Edit CMS
  metadata* → `dc.rights`, per language; the stack adds `dc.rights` to that list)
  takes precedence over the file. Without either, the upstream text is shown.
- Templates with Polish and English examples are in `texts/*.example`; they
  contain placeholders in `[brackets]` that must be filled in.

How it works: the image patches the two Angular templates at build time
(`images/frontend/site/patch-templates.js`) to show a translation key if it is
set; at start, `apply-site.js` puts the file contents into those keys.

## UI configuration

`ui/config.yml` uses the format of dspace-angular's `config.yml`
(`config/config.example.yml` upstream) and is read after the built-in
configuration and the generated languages (`UI_LANGUAGES`); `DSPACE_*` variables
in `.env` still win over it. Use it for what `.env` cannot express: lists
(themes, browse-by settings, ...). A list replaces the default list as a whole.

## Deposit licence

`license/default.license` is the licence the submitter accepts in the last step
of a submission (DSpace `config/default.license`). DSpace looks for
`default_<language>.license` for the submitter's UI language first, so
`site.example/` ships a generic Polish licence as `default.license` and its
English version as `default_en.license`. **Have the text reviewed by your
institution** before going live.

A collection can have its own licence: *Edit collection* → *Licence* in the UI
(stored in the database, not in `site/`).

## DSpace configuration files

Any file under `dspace-config/` replaces the file with the same path under
`/dspace/config/` in the backend and cron containers, e.g.:

- `dspace-config/local.cfg` — DSpace settings (environment variables from `.env`
  still win over it); handy for long or multi-line values;
- `dspace-config/emails/*` — e-mail templates (e.g. Polish versions);
- `dspace-config/submission-forms.xml`, `item-submission.xml` — submission forms.

Copy the upstream file out of the image first and edit it, e.g.
`docker compose cp backend:/dspace/config/submission-forms.xml site/dspace-config/`.
Restart `backend` and `cron` after a change; wrong XML stops the backend from
starting (check `docker compose logs backend`).

## Caching

Translations, logo, favicons and banner keep their file names when replaced. The
Caddy configuration makes browsers revalidate those files (`Cache-Control:
no-cache`) instead of caching them for a week, so a change is visible on the next
page load. Behind another reverse proxy, make sure it does not cache them longer.
