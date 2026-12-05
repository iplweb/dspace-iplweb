"""Command line: the web version (default), the TUI, init, history, catalog building and the Markdown reference.

In the image this is the entry point: docker run ... IMAGE [web|tui|init|history ...].
The commands that work on the project directory first become its owner
(container.drop_privileges) when the container was started as root.
"""

import argparse
import os
import sys
from pathlib import Path

from . import container
from .core.catalog import Catalog, build_catalog, save_catalog
from .core.reference import write_reference
from .core.stack import Compose, affected_services

DEFAULT_PROJECT = os.environ.get("CONFIGURATOR_PROJECT", "/project")
DEFAULT_CATALOG = os.environ.get("CONFIGURATOR_CATALOG", "/app/catalog.json")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="dspace-configurator", description=__doc__)
    sub = parser.add_subparsers(dest="command")

    web = sub.add_parser("web", help="the editor in the browser (default)")
    web.add_argument("--project", default=DEFAULT_PROJECT)
    web.add_argument("--catalog", default=DEFAULT_CATALOG)
    web.add_argument(
        "--host",
        default=os.environ.get("CONFIGURATOR_HOST", "127.0.0.1"),
        help="address to listen on (the image sets 0.0.0.0: publish it with -p 127.0.0.1:...)",
    )
    web.add_argument(
        "--port", type=int, default=None, help=f"port to listen on (env PORT, default {container.DEFAULT_PORT})"
    )
    web.add_argument(
        "--public-port",
        type=int,
        default=None,
        help="the host port it is published on, for the printed address and the Host check (env PUBLIC_PORT)",
    )
    web.add_argument("--no-history", action="store_true", help="no configuration snapshot for this session")

    tui = sub.add_parser("tui", help="edit .env in a text-mode editor (docker run -it)")
    tui.add_argument("--project", default=DEFAULT_PROJECT, help="directory with .env, .env.example, docker-compose.yml")
    tui.add_argument("--catalog", default=DEFAULT_CATALOG)
    tui.add_argument("--no-history", action="store_true", help="no configuration snapshot for this session")

    init = sub.add_parser("init", help="create .env (generated secrets) and site/ from the examples, like make init")
    init.add_argument("--project", default=DEFAULT_PROJECT)

    build = sub.add_parser("build-catalog", help="parse the release's config files into a JSON catalog")
    build.add_argument("--cfg-dir", required=True, help="DSpace config directory (dspace.cfg, modules/)")
    build.add_argument("--ui-config", required=True, help="the UI's config.example.yml")
    build.add_argument("--dspace-version", default="")
    build.add_argument("--stack-version", default="")
    build.add_argument("--ui-defaults", help="the UI image's site-tools/defaults.json (language codes)")
    build.add_argument("--out", required=True)

    ref = sub.add_parser("reference", help="write the Markdown settings reference")
    ref.add_argument("--catalog", default=DEFAULT_CATALOG)
    ref.add_argument("--out", required=True, help="output directory, e.g. docs/reference")

    services = sub.add_parser("services", help="print the services to recreate after the given keys changed")
    services.add_argument("--project", default=DEFAULT_PROJECT)
    services.add_argument("keys", nargs="+")

    hist = sub.add_parser("history", help="configuration snapshots: snapshot, finish, list, diff, restore")
    hist.add_argument("--project", default=DEFAULT_PROJECT)
    hist_sub = hist.add_subparsers(dest="action", required=True)
    snap = hist_sub.add_parser("snapshot", help="save the current configuration; prints the snapshot id")
    snap.add_argument("--tool", default="manual", help="what is about to change it (web, tui, ...)")
    snap.add_argument("--label", default="")
    fin = hist_sub.add_parser("finish", help="after a session: drop the snapshot if nothing changed")
    fin.add_argument("id")
    hist_sub.add_parser("list", help="list the snapshots, newest first")
    diff = hist_sub.add_parser("diff", help="differences between a snapshot and now (secrets masked)")
    diff.add_argument("id")
    rest = hist_sub.add_parser("restore", help="restore a snapshot (the current state is saved first)")
    rest.add_argument("id")
    rest.add_argument("--yes", action="store_true", help="do not ask")

    args = parser.parse_args(argv)
    if args.command is None:
        args = parser.parse_args([*(argv if argv is not None else sys.argv[1:]), "web"])
    command = args.command

    if command != "build-catalog":
        try:
            container.drop_privileges(Path(getattr(args, "project", DEFAULT_PROJECT)))
        except container.PrivilegeError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1

    if command == "build-catalog":
        catalog = build_catalog(
            Path(args.cfg_dir),
            Path(args.ui_config),
            args.dspace_version,
            args.stack_version,
            Path(args.ui_defaults) if args.ui_defaults else None,
        )
        save_catalog(catalog, Path(args.out))
        print(f"{len(catalog['backend'])} backend and {len(catalog['frontend'])} UI settings -> {args.out}")
        return 0
    if command == "reference":
        written = write_reference(Catalog.load(Path(args.catalog)), Path(args.out))
        total = sum(p.stat().st_size for p in written)
        print(f"{len(written)} files, {total // 1024} KiB -> {args.out}")
        return 0
    if command == "services":
        compose = Compose.load([Path(args.project) / "docker-compose.yml"])
        print(" ".join(affected_services(args.keys, compose)))
        return 0

    if command == "history":
        from .history_cli import run_history

        return run_history(args)

    project = Path(getattr(args, "project", DEFAULT_PROJECT))
    problem = container.check_project(project)
    if problem:
        print(problem, file=sys.stderr)
        return 2
    if command == "init":
        return _init(project)
    if command == "tui" and not (project / ".env").exists():
        print(
            f"{project / '.env'} not found. Create it first: make init, or the same in the container:\n"
            f'    docker run --rm -v "$PWD:/project" {container.IMAGE} init\n'
            "(or start the web version, which offers to create it).",
            file=sys.stderr,
        )
        return 1
    catalog_path = Path(getattr(args, "catalog", DEFAULT_CATALOG))
    catalog = Catalog.load(catalog_path) if catalog_path.exists() else None
    if catalog is None:
        print(f"warning: no catalog at {catalog_path}, only stack settings are available", file=sys.stderr)

    if command == "web":
        from .web.app import serve  # Starlette/uvicorn are only needed here

        port = args.port or container.env_port("PORT", container.DEFAULT_PORT)
        public_port = args.public_port or container.env_port("PUBLIC_PORT", None)
        return serve(project, catalog, args.host, port, public_port=public_port, history=not args.no_history)

    from .tui import run  # Textual is only needed here

    return run(project, catalog, history=not args.no_history)


def _init(project: Path) -> int:
    from .core.bootstrap import BootstrapError, init_project

    try:
        created = init_project(project)
    except BootstrapError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    source = " (from the copy in the image)" if created.bundled else ""
    print(f"Created .env{source} with generated {', '.join(created.secrets) or 'secrets'}.")
    if created.site is not None:
        print("Created site/ from site.example/ (logo, texts, licence: see site/README.md).")
    print("Now set DSPACE_PUBLIC_URL and ADMIN_EMAIL: start the configurator (web) or edit .env.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
