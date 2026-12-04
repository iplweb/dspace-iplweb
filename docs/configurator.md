# Configurator (`make configure`)

`make configure` opens a text-mode editor for `.env` that knows every setting of
this release: the stack's own (`.env.example`, `docker-compose.yml`), all DSpace
backend keys (`dspace.cfg`, `modules/*.cfg`, with their comments and defaults) and
the UI's `config.yml` settings. The list is built from the images themselves
(`images/configurator`, built from the backend and frontend images), so it always
matches the DSpace version you run. The same list is in the
[settings reference](reference/index.md) (`make config-reference` regenerates it).

The editor runs in a container (`docker run` as your user, without network or
Docker socket access): the host needs only Docker and make.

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
  `Recreate services backend cron now? [y/N]` and runs
  `docker compose up -d --no-deps <services>` (a backend restart takes a few
  minutes). Other services that read `.env` keep running; the next plain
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

## Development

`images/configurator` is a uv project: `uv run pytest`. The parsing, `.env`
round-tripping, validation and service mapping live in
`dspace_configurator.core` (no UI imports); `core.workspace.Workspace` is the API a
web version will use (search, set/unset with validation, save, services to
recreate). Subcommands of the image: `tui` (default), `build-catalog`,
`reference --out DIR`, `services KEY…`.

**Roadmap:** a web version for administrators, behind the DSpace login like the
Cronicle panel, reusing the same core.
