# Configurator (`make web-configure`, `make configure`)

Two editors for the per-installation settings, both running in a container from
the same image (`images/configurator`), writing files as the owner of the
project directory, without access to the Docker socket. Both work before DSpace
was ever started — even before `.env` exists: they edit files, nothing else.

- In the browser (the default): settings (`.env`), site content (`site/`: logo,
  favicon, banner, licence, texts, CSS, translations, UI configuration) and the
  PostgreSQL parameters set by hand.
- In the terminal (`tui`): the settings (`.env`) in a text-mode editor.

Both know every setting of this release: the stack's own (`.env.example`,
`docker-compose.yml`), all DSpace backend keys (`dspace.cfg`, `modules/*.cfg`,
with their comments and defaults) and the UI's `config.yml` settings. The list
is built from the images themselves (the configurator image is built from the
backend and frontend images), so it always matches the DSpace version you run.
The same list is in the [settings reference](reference/index.md)
(`make config-reference` regenerates it).

## Quick start without make

All it needs is Docker (Docker Engine on Linux, Docker Desktop on macOS and
Windows). In the directory you cloned the stack into
(`git clone https://github.com/iplweb/dspace-iplweb.git`), run:

Linux, macOS (bash, zsh):

    docker run --rm -it -p 127.0.0.1:8765:8765 -v "$PWD:/project" ghcr.io/iplweb/dspace-configurator:0.5.10-dspace10.2

Windows PowerShell:

    docker run --rm -it -p 127.0.0.1:8765:8765 -v "${PWD}:/project" ghcr.io/iplweb/dspace-configurator:0.5.10-dspace10.2

Windows cmd.exe:

    docker run --rm -it -p 127.0.0.1:8765:8765 -v "%cd%:/project" ghcr.io/iplweb/dspace-configurator:0.5.10-dspace10.2

(The tag is the stack's `VERSION` and DSpace version, as in `docker-compose.yml`.)
It prints the address to open:

      DSpace configurator. Open this address in your browser:

          http://127.0.0.1:8765/?token=SJSRDhYHuqEp…

      On a remote server: on your own computer open a tunnel,
          ssh -L 8765:127.0.0.1:8765 you@your-server
      and open the address above in your local browser.

Edit, then click **Zakończ / Finish** (or press Ctrl-C in the terminal; `docker
stop` does the same). The configuration snapshot is finished (see
[Change history](#change-history-make-config-history)) and the commands that
apply the changes are printed — and shown on the *Finish* page with copy
buttons — for you to run in the project directory:

    docker compose up -d --no-deps backend cron
    docker compose restart frontend

The container cannot run them itself: it has no access to Docker, by design.
If the stack is not running, there is nothing to apply: `docker compose up -d`
starts it with the new settings.

- **No `.env` yet**: the start page offers to create it, as `make init` does —
  from `.env.example` with newly generated `POSTGRES_PASSWORD`,
  `CRON_ADMIN_PASSWORD`, `CRON_SECRET_KEY`, `MCP_SECRET_KEY` and `TWO_FACTOR_KEY`
  (mode 600), and
  `site/` from `site.example/`. Both examples are also bundled in the image,
  for a directory that lacks them. The same without the browser:
  `docker run --rm -v "$PWD:/project" IMAGE init`. An empty directory (or none
  mounted) and one that is clearly not a dspace-iplweb checkout get a message
  saying what to do.
- **Another port**: `-p 127.0.0.1:9000:8765` publishes it on 9000 of the host;
  add `-e PUBLIC_PORT=9000` so that the printed address says 9000 (without it,
  open port 9000 yourself). `-e PORT=…` changes the port inside the container.
- **The terminal version**: append `tui` to the command (the `-p` is not
  needed): `docker run --rm -it -v "$PWD:/project" IMAGE tui`.
- **File ownership**: the container starts as root only to look up the owner
  of the mounted directory and become that user (uid and gid) before doing
  anything else, so files it writes belong to you on Linux without a `--user`
  flag. A directory owned by root (e.g. `/opt/dspace-iplweb`) is written as
  root. On Docker Desktop (macOS, Windows) and with rootless Docker, ownership
  is mapped to your user by Docker anyway. Started with `--user UID:GID`, it
  stays that user. `.env` keeps mode 600.
- **Publish on 127.0.0.1 only.** Inside the container the server listens on all
  interfaces (a published port needs that); `-p 127.0.0.1:…` keeps it off the
  network. Never use `-p 8765:8765`.
- **Hardened** (what `make web-configure` uses): no capabilities except the two
  needed to switch to the directory's owner, a read-only root filesystem:

        docker run --rm -it --cap-drop ALL --cap-add SETUID --cap-add SETGID \
            --security-opt no-new-privileges --read-only --tmpfs /tmp \
            -p 127.0.0.1:8765:8765 -v "$PWD:/project" IMAGE

  With `--cap-drop ALL` alone it cannot switch users and says so; add the two
  capabilities or run it with `--user "$(id -u):$(id -g)"`.
- An absolute `SITE_DIR` (outside the project) must be mounted too:
  `-v /srv/site:/site -e CONFIGURATOR_SITE=/site` (make does it for you).

## Web version (`make web-configure`)

`make web-configure` runs the same container (hardened, as above), and on top
of that picks a free port (8765, or the next free one; `CONFIGURATOR_PORT=…` to
start elsewhere), opens the browser on a desktop, and afterwards asks whether to
apply the changes:

    $ make web-configure

      DSpace configurator. Open this address in your browser:

          http://127.0.0.1:8765/?token=3f9c…

On a desktop the browser opens by itself. On a server (over SSH, or without a
display) open the tunnel the output shows (make fills in the server's name)
from your computer:

      ssh -L 8765:127.0.0.1:8765 repo.example.edu.pl

and you open the same address in your local browser.

Access: the port is published on `127.0.0.1` only, and the address carries a
random token generated for this session. The first visit exchanges it for a
cookie (HttpOnly, SameSite=Strict) and removes it from the address bar;
requests without the cookie are refused, every form carries a CSRF token, and
requests whose `Host` is not `127.0.0.1`/`localhost`/`[::1]` are refused (no
DNS rebinding) — and, when the published port is known (`PUBLIC_PORT`, which
make sets), whose port is not that one. The token is valid until the session
ends, so you can open the address in a second browser too.

The interface is in **Polish** by default and available in English, French,
Spanish, German, Ukrainian, Czech, Simplified Chinese and Japanese. Choose the
language in the drop-down in the top bar (it is a plain form, so it works
without JavaScript; the choice is remembered in a cookie), or with `?lang=fr` in
the address. Without a choice, the language your browser asks for
(`Accept-Language`) is used if there is one for it: regional variants map to
their language (`fr-CA` → French, `zh-CN` / `zh-SG` → Simplified Chinese,
`ja-JP` → Japanese; `zh-TW` / `zh-HK` are not mapped to Simplified Chinese);
if none matches, Polish. Names and help of the commonly changed settings and of
the groups, validation messages and the `site/` file descriptions are
translated; the full descriptions of the other settings are the English
comments of DSpace's configuration files. Any string missing in a language is
shown in English. The languages other than Polish and English are machine
translations (terminology after DSpace's own UI translations); their pages say
so and ask for corrections: see [Translations](#translations).

Pages:

- **Najważniejsze / Essentials** (start page) — what every installation must
  set, as one short form with plain-language help: repository name, public
  address, the web interface (dspace-plain or Angular, `FRONTEND`, see
  [Web interface](frontend.md)), first administrator's e-mail and the address for system
  notifications, outgoing mail (server, port, encryption, login, sender), UI
  languages and the default one, Handle prefix; below it the logo and icons
  (upload with preview) and the privacy statement / end user agreement per UI
  language. A checklist at the top shows what is done, what is still
  **required** (placeholders such as `smtp.example.com`, `*@myu.edu`, a
  `example.edu.pl` address, missing secrets — run `make init`) and what is
  **recommended** (Handle prefix other than `123456789`, logo, icon, texts). It
  works on the files alone, so it is meaningful before DSpace ever ran.
- **Groups** (sidebar) — every setting of the release in exactly one topic group:
  Ogólne, Adres i proxy, Poczta, Języki, Wygląd i treść, Logowanie i konta,
  Wyszukiwanie i przeglądanie, OAI-PMH, Statystyki, Pliki i podglądy, Zgłoszenia i
  workflow, Identyfikatory (Handle, DOI), Zadania (cron), Baza danych, MCP, Zasoby
  (RAM/CPU) and Zaawansowane. Backend keys are sorted by their file
  (`modules/oai.cfg` → OAI-PMH, `modules/authentication-*.cfg` → Logowanie i konta,
  …) and, for `dspace.cfg`, by key prefix (`mail.*`, `db.*`, `handle.*`, …); UI
  settings by their `config.yml` section; stack variables by name. What matches no
  rule is in **Zaawansowane**, listed by file (and `dspace.cfg` section). Stack
  settings (`.env.example`) sit in the same groups as the DSpace ones; a variable
  that is both (`dspace__P__name`) is listed once. Each group page shows its
  commonly changed settings first as a form (one *Save* for all of them), then
  *Pokaż wszystkie (N)*: the full list of the group, 40 per page, with a filter
  (*set in .env* / *differs from the default*) and a search inside the group.
  *Wygląd i treść* also holds the `site/` files, *Baza danych* the PostgreSQL
  parameters.
- **Search** (top bar, every page) — over all settings: keys, variable names,
  files, descriptions and the Polish/English names of settings and groups
  ("poczta", "handle", `mail.server`); results grouped by group, the named
  settings first.
- **A setting's page** (the key next to each field, or a search result) — the
  description, the default (or the commented-out example, which is not active),
  the current value and which services must be recreated; *Usuń z .env*
  comments the line out so the default applies.
- **Podsumowanie i zakończenie / Summary & finish** — what changed (before →
  now; secrets hidden), and in plain words which services will be recreated or
  restarted, why (which change needs it) and what that means (e.g. the backend
  takes a few minutes to start).

Forms: true/false settings are switches (or *DSpace default / Yes / No* when the
release only shows a commented-out example), known enumerations are selects
(mail encryption, login methods, ORCID environment, …), numbers are number
fields with units, URLs and e-mail addresses are checked, passwords and secrets
are masked with *Pokaż / Show*. A value equal to what the form showed (the
current value, or the default when unset) is not written, so defaults stay out
of `.env`; *Przywróć domyślne* next to a set value removes it. Changed fields
are marked and the save bar warns about unsaved changes (and so does the
browser when you leave the page). Errors are shown at the field, in the UI language;
the valid fields of the same form are saved.

The `site/` files: upload or replace the logo, favicons and banner (with a
preview), write or upload the deposit licence, privacy statement and end user
agreement per UI language (starting from the templates in `*.example` if you
like), custom CSS files, translation overrides (`i18n/<lang>.json`) and
`ui/config.yml`; remove any of them. Files are checked before they are
written: image type against the extension, size limits, SVG without scripts,
UTF-8 text, valid JSON (`{"key": "text"}`) and YAML, language codes of the
release. Only the known file names can be written (no other paths). The
licence, privacy statement and end user agreement are only the *initial*
content: DSpace administrators change them later in the UI (*Edit CMS
metadata*), and what is saved there wins. The PostgreSQL parameters are
`postgres/postgresql.local.env` (`POSTGRESQL_CONF_*` lines, see
[Database](database.md)), with the values from `make db-autotune` for
reference.

Every change is written to its file at once: `.env` the same way as the TUI
(below; the file as it was before the session is kept as `.env.bak`), `site/`
files atomically and readable for the containers (mode 644); a file you replace
or remove is first copied to `.configure-backup/<time>/site/`. Running
containers are not touched while you edit.

*Finish* (or Ctrl-C in the terminal, or `docker stop`) ends the session and
removes the container; the page and the terminal show the commands that apply
the changes. With `make web-configure`, make then asks

    Apply the changes now (recreate backend cron, restart frontend)? [y/N]

and runs `docker compose up -d --no-deps <services>` for changed settings and
`docker compose restart <services>` for changed `site/` files (which are read at
start, so their containers must be restarted, not recreated). If the stack is
not running, nothing is done: the next `make up` starts it with the new
settings.

`SITE_DIR` in `.env` is honoured; an absolute path outside the project is
mounted into the container as well.

## Text-mode version (`make configure`)

`make configure` edits `.env` only, in the terminal (the container has no
network). Without make: `docker run --rm -it -v "$PWD:/project" IMAGE tui`.

- Tabs: **Stack** / **DSpace backend** / **Frontend**; the *Topic* column shows the
  same group as the web version (in English). `/` searches keys, variable
  names, files and descriptions; `c` switches between all settings, those set in
  `.env`, and those that differ from the default. The detail pane shows the
  description, the default (or the commented-out example), the current value and
  which services must be recreated.
- `Enter` (or `e`) edits a value — checked for true/false, numbers, URLs, e-mail
  addresses. Settings with a fixed set of values (`FRONTEND`, `PLAIN_THEME`,
  the proxy mode, the handle server…) get a list with the labels and help of
  the web version. When `.env` has no `FRONTEND`, the editor says on start that
  the installation runs Angular and that dspace-plain is available. `u` removes it from `.env` so the default applies: the line is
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

## Change history (`make config-history`)

Before every editing session — web or terminal, with make or without — the
configurator saves the whole configuration itself (inside the container, at the
start of the session): `.env`, every file of `site/` (or `SITE_DIR`),
`postgres/postgresql.local.env`, and `postgres/postgresql.env` (generated by
`make db-autotune`; kept for reference and diffs, never restored). A snapshot
is `.configure-history/<UTC time>[-label]/` with `config.tar.gz` and
`manifest.json` (time, user, tool, every file with its SHA-256 and mode). The
directory is mode 700 and the files 600 (`.env` holds secrets); it is
git-ignored. When the session ends (Finish, quitting the TUI, Ctrl-C or
`docker stop`), the snapshot is dropped if nothing changed;
otherwise the manifest records what changed: `.env` keys (with before/after
values, secret values masked) and `site/` files added, changed or removed.

    $ make config-history
    20261205T101530Z   2026-12-05T10:15:30Z web  alice  .env: DSPACE_PUBLIC_URL; site: ~branding/logo.svg
    $ make config-diff SNAP=20261205T101530Z      # snapshot -> now, secrets masked
    $ make config-restore SNAP=20261205T101530Z

`config-diff` shows `.env` (secret values masked) and the `site/` files by name,
with a line diff for text files. `config-restore` lists what it will do — files
restored, files added since that will be **removed** — asks, saves the current
state first (a snapshot labelled `before-restore`, so a restore can be undone
the same way), makes the files exactly as in the snapshot (contents and modes),
and then asks, like the editors, which services to recreate or restart
(computed from what differs). Without a terminal it needs confirmation
in advance (the image's `history restore ID --yes`).

The web version has the same as **Historia zmian / Change history** (sidebar):
the list, each snapshot's differences, and *Przywróć tę wersję / Restore this
version* behind a confirmation checkbox. A restore there counts as changes of
the session: the summary and the final question about recreating/restarting
include it.

Retention: the newest `CONFIG_HISTORY_KEEP` snapshots are kept (default 50,
from the environment or `.env`); the newest 5 are never removed automatically.
A snapshot whose session never finished (e.g. the machine went down) is listed
as *session in progress*.

`.env.bak` (the `.env` before the session) and `.configure-backup/<time>/site/`
(each replaced or removed `site/` file) are still written, for compatibility
with existing habits and scripts; the history supersedes them and they may go
in a later release.

## Limitations

- Descriptions are the raw comment blocks of the cfg / YAML files; a key directly
  below another one may show the previous key's comment.
- Which services to recreate is a heuristic (rules in `core/stack.py`).
- No validation of enumerations listed only in comments.
- Web version: `site/dspace-config/` (DSpace configuration files) is not
  editable there; edit those files by hand. The container uses Docker's default
  network (a published port needs one), so unlike the TUI it is not cut off from
  the network; it does not use it.
- An image built before it could run on its own (no `--public-port`, no
  `init`) is refused by make: rebuild it with
  `docker compose --profile tools build configurator`.
- Docker Desktop on Windows and macOS: tested only through the same commands on
  Linux; on Windows `.env` permissions are whatever the Windows filesystem gives
  (mode 600 cannot be kept there).
- A session killed hard (`docker kill`, the machine going down) leaves its
  snapshot open and writes no apply files; nothing else is lost (every change
  was already written).
- Snapshots taken without make record the uid as the user (the container has no
  user names); make passes your login name.

## Development

`images/configurator` is a uv project: `uv run pytest`. The parsing, `.env`
round-tripping, validation, service mapping and the `site/` rules live in
`dspace_configurator.core` (no UI imports): `core.workspace.Workspace` (settings),
`core.groups` (topic groups, their rules and the commonly changed settings; a
new release's keys fall into *Zaawansowane* until a rule covers them), `core.essentials` (the start page checklist),
`core.site` (the known `site/` files, content checks, safe writes),
`core.pgconf` (`postgresql.local.env`), `core.history` (snapshots; CLI `history`, `history_cli.py`). The TUI (`tui.py`, Textual) and the web
version (`web/`, Starlette + Jinja templates, no JavaScript build; all texts in
`dspace_configurator/i18n/<code>.json`, see below) are thin
layers over it. `CONFIGURATOR_TEST_CATALOG=catalog.json uv run pytest` also
checks the featured keys against a real release catalog (`docker run --rm
--entrypoint cat <configurator image> /app/catalog.json > catalog.json`). Subcommands of the image: `web` (default),
`tui`, `init`, `history …`, `build-catalog`, `reference --out DIR`, `services KEY…`.
`dspace_configurator.container` holds what running as a plain `docker run`
needs (switching to the directory's owner, the directory checks, the printed
address and apply commands); `core.bootstrap` creates `.env` and `site/` like
`make init`. The image is built with three extra contexts: the backend and
frontend images (the catalog) and the repository root (`stack`, for the bundled
`.env.example` and `site.example/`), see `additional_contexts` in
`docker-compose.yml`.
`scripts/web-configure.sh` runs the web container for make; `scripts/config-history.sh` runs `history` in the image (`make config-*`); `scripts/configure-apply.sh`
asks and applies after both editors (`.configure-apply`: services to recreate,
`.configure-restart`: services to restart).

### Translations

Every text of the web version (UI strings, group names and descriptions,
labels, help and choices of the commonly changed settings, service names,
`site/` file descriptions, validation messages) is in one JSON file per
language: `images/configurator/src/dspace_configurator/i18n/<code>.json`.
**Adding a language is adding one file** — contributions and corrections are
welcome (a pull request on github.com/iplweb/dspace-iplweb):

1. Copy `en.json` (the reference: it has every key) to `<code>.json`, where
   `<code>` is a BCP 47 tag: `it`, `pt-BR`, `zh-Hant`. The drop-down lists the
   files it finds; `Accept-Language` maps regional variants to it.
2. Set the metadata at the top: `"_language"` — the language's own name, as
   shown in the drop-down (`"Italiano"`); `"_english_name"`; and
   `"_machine_translated"` — `true` for a machine translation (every page then
   shows the `app.machine_translated` note asking for corrections), `false`
   once a speaker has reviewed it.
3. Translate the values; keep the keys, and keep every `{placeholder}` (`{n}`,
   `{name}`, `{services}` …) — they are filled in by the program. Do not
   translate DSpace keys, variable names, file names, `make` commands. Keys
   ending in `.choice:<value>` are the labels of a select's options; `core.*`
   are the validation messages of the core (it works in English, the patterns
   are `CORE_MESSAGES` in `i18n/__init__.py`). For DSpace terms (item,
   collection, community, bitstream, submission, workflow) use the words of
   DSpace's own UI translation for the language
   (`src/assets/i18n/<lang>.json5` in dspace-angular).
4. `uv run pytest tests/test_i18n.py` (in `images/configurator`) checks the file:
   same keys as `en.json` (none missing, none extra), placeholders preserved,
   no empty strings. A key missing at run time falls back to English, never to
   a blank or the key's name.
5. Rebuild the image (`docker compose --profile tools build configurator`).

A new UI string or featured setting must be added to every file (the tests
list what is missing where); a machine translation is fine for the languages
nobody on the team speaks. Should a key still be missing at run time, the
English text is shown.

**Roadmap:** a web version for administrators of a running site, behind the
DSpace login like the Cronicle panel, reusing the same core.
