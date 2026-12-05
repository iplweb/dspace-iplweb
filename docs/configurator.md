# Configurator (`make web-configure`, `make configure`)

Two editors for the per-installation settings, both running in a container from
the same image (`images/configurator`), as your user, without access to the
Docker socket: the host needs only Docker and make. Both work before DSpace was
ever started (only `make init` is needed first): they edit files, nothing else.

- `make web-configure` — in the browser: settings (`.env`), site content
  (`site/`: logo, favicon, banner, licence, texts, CSS, translations, UI
  configuration) and the PostgreSQL parameters set by hand.
- `make configure` — the settings (`.env`) in a text-mode editor (TUI).

Both know every setting of this release: the stack's own (`.env.example`,
`docker-compose.yml`), all DSpace backend keys (`dspace.cfg`, `modules/*.cfg`,
with their comments and defaults) and the UI's `config.yml` settings. The list
is built from the images themselves (the configurator image is built from the
backend and frontend images), so it always matches the DSpace version you run.
The same list is in the [settings reference](reference/index.md)
(`make config-reference` regenerates it).

## Web version (`make web-configure`)

    $ make web-configure

      Web configurator: http://127.0.0.1:32768/?token=3f9c…

On a desktop the browser opens by itself. On a server (over SSH, or without a
display) make prints the tunnel to open from your computer instead:

      ssh -L 32768:127.0.0.1:32768 repo.example.edu.pl

and you open the same address in your local browser.

Access: the port is published on `127.0.0.1` only (a random free port), and
the address carries a random token generated for this session. The first
visit exchanges it for a cookie (HttpOnly, SameSite=Strict) and removes it from
the address bar; requests without the cookie are refused, every form carries a
CSRF token, and requests whose `Host` is not `127.0.0.1`/`localhost` are
refused (no DNS rebinding). The token is valid until the session ends, so you
can open the address in a second browser too.

Pages:

- **Settings** — tabs *Stack* / *DSpace backend* / *User interface*, search over
  keys, variable names, files and descriptions, filters *set in .env* and
  *differs from the default*. A setting's page shows the description, the
  default (or the commented-out example), the current value and which services
  must be recreated; *Save* checks the value (true/false, numbers, URLs, e-mail
  addresses), *Remove from .env* comments the line out so the default applies.
  Passwords and secrets are hidden in the list (shown on their own page).
- **Site content** — every file of the documented `site/` layout ([Site
  content](site.md)): upload or replace the logo, favicons and banner (with a
  preview), write or upload the deposit licence, privacy statement and end user
  agreement per UI language (starting from the templates in `*.example` if you
  like), custom CSS files, translation overrides (`i18n/<lang>.json`) and
  `ui/config.yml`; remove any of them. Files are checked before they are
  written: image type against the extension, size limits, SVG without scripts,
  UTF-8 text, valid JSON (`{"key": "text"}`) and YAML, language codes of the
  release. Only the known file names can be written (no other paths). The
  licence, privacy statement and end user agreement are only the *initial*
  content: DSpace administrators change them later in the UI (*Edit CMS
  metadata*), and what is saved there wins.
- **PostgreSQL** — `postgres/postgresql.local.env` (`POSTGRESQL_CONF_*` lines,
  see [Database](database.md)), with the values from `make db-autotune` for
  reference.
- **Summary & finish** — what changed in this session and what has to be
  recreated or restarted.

Every change is written to its file at once: `.env` the same way as the TUI
(below; the file as it was before the session is kept as `.env.bak`), `site/`
files atomically and readable for the containers (mode 644); a file you replace
or remove is first copied to `.configure-backup/<time>/site/`. Running
containers are not touched while you edit.

*Finish* (or Ctrl-C in the terminal) ends the session and removes the
container. Then make asks

    Apply the changes now (recreate backend cron, restart frontend)? [y/N]

and runs `docker compose up -d --no-deps <services>` for changed settings and
`docker compose restart <services>` for changed `site/` files (which are read at
start, so their containers must be restarted, not recreated). If the stack is
not running, nothing is done: the next `make up` starts it with the new
settings.

`SITE_DIR` in `.env` is honoured; an absolute path outside the project is
mounted into the container as well.

## Text-mode version (`make configure`)

`make configure` edits `.env` only, in the terminal (the container has no network).

- Tabs: **Stack** / **DSpace backend** / **Frontend**. `/` searches keys, variable
  names, files and descriptions; `c` switches between all settings, those set in
  `.env`, and those that differ from the default. The detail pane shows the
  description, the default (or the commented-out example), the current value and
  which services must be recreated.
- `Enter` (or `e`) edits a value — checked for true/false, numbers, URLs, e-mail
  addresses. `u` removes it from `.env` so the default applies: the line is
  commented out, not deleted, and reused if you set it again. `Ctrl+S` saves; the
  previous file is kept as `.env.bak` (same permissions). `q` quits and asks about
  unsaved changes.
- Settings fixed by `docker-compose.yml` (e.g. `dspace.dir`, the UI port) are shown
  but cannot be changed: the compose file wins over `.env`. Required keys
  (`DSPACE_PUBLIC_URL`, secrets) cannot be removed. UI lists cannot be set through
  `.env`; they go into `site/ui/config.yml`.
- After quitting, if anything was saved, make asks
  `Apply the changes now (recreate backend cron)? [y/N]` and runs
  `docker compose up -d --no-deps <services>` (a backend restart takes a few
  minutes); if the stack is not running, it does nothing. Other services that read `.env` keep running; the next plain
  `docker compose up -d` recreates them too, since their configuration hash changed.

Values are written the way Docker Compose reads them: a `$` is stored as `$$`
(DSpace values like `${dspace.dir}/x` need this), values with ` #` or leading
spaces are quoted. `.env` can still be edited by hand; the editor keeps comments,
order and untouched lines byte for byte. New keys go under their `.env.example`
section, other backend/UI keys under the "Any other backend setting" / "Any UI
setting" sections, anything else under `# --- Set by make configure ---`.

## Limitations

- Descriptions are the raw comment blocks of the cfg / YAML files; a key directly
  below another one may show the previous key's comment.
- Which services to recreate is a heuristic (rules in `core/stack.py`).
- No validation of enumerations listed only in comments.
- Web version: `site/dspace-config/` (DSpace configuration files) is not
  editable there; edit those files by hand. The container uses Docker's default
  network (a published port needs one), so unlike the TUI it is not cut off from
  the network; it does not use it.
- An image built before the web version existed has no `web` command: rebuild it
  with `docker compose --profile tools build configurator`.

## Development

`images/configurator` is a uv project: `uv run pytest`. The parsing, `.env`
round-tripping, validation, service mapping and the `site/` rules live in
`dspace_configurator.core` (no UI imports): `core.workspace.Workspace` (settings),
`core.site` (the known `site/` files, content checks, safe writes),
`core.pgconf` (`postgresql.local.env`). The TUI (`tui.py`, Textual) and the web
version (`web/`, Starlette + Jinja templates, no JavaScript build) are thin
layers over it. Subcommands of the image: `tui` (default), `web`,
`build-catalog`, `reference --out DIR`, `services KEY…`.
`scripts/web-configure.sh` starts the web container; `scripts/configure-apply.sh`
asks and applies after both editors (`.configure-apply`: services to recreate,
`.configure-restart`: services to restart).

**Roadmap:** a web version for administrators of a running site, behind the
DSpace login like the Cronicle panel, reusing the same core.
