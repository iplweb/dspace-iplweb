"""Command line: the TUI (default), the web version, catalog building and the Markdown reference."""

import argparse
import os
import sys
from pathlib import Path

from .core.catalog import Catalog, build_catalog, save_catalog
from .core.reference import write_reference
from .core.stack import Compose, affected_services

DEFAULT_PROJECT = os.environ.get("CONFIGURATOR_PROJECT", "/project")
DEFAULT_CATALOG = os.environ.get("CONFIGURATOR_CATALOG", "/app/catalog.json")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="dspace-configurator", description=__doc__)
    sub = parser.add_subparsers(dest="command")

    tui = sub.add_parser("tui", help="edit .env interactively (default)")
    tui.add_argument("--project", default=DEFAULT_PROJECT, help="directory with .env, .env.example, docker-compose.yml")
    tui.add_argument("--catalog", default=DEFAULT_CATALOG)

    web = sub.add_parser("web", help="web version of the editor, for make web-configure")
    web.add_argument("--project", default=DEFAULT_PROJECT)
    web.add_argument("--catalog", default=DEFAULT_CATALOG)
    web.add_argument("--host", default="127.0.0.1", help="address to listen on (0.0.0.0 inside the container)")
    web.add_argument("--port", type=int, default=8000)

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
    command = args.command or "tui"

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
    if not (project / ".env").exists():
        print(f"{project / '.env'} not found: run 'make init' first.", file=sys.stderr)
        return 1
    catalog_path = Path(getattr(args, "catalog", DEFAULT_CATALOG))
    catalog = Catalog.load(catalog_path) if catalog_path.exists() else None
    if catalog is None:
        print(f"warning: no catalog at {catalog_path}, only stack settings are available", file=sys.stderr)

    if command == "web":
        from .web.app import serve  # Starlette/uvicorn are only needed here

        return serve(project, catalog, args.host, args.port)

    from .tui import run  # Textual is only needed here

    return run(project, catalog)


if __name__ == "__main__":
    sys.exit(main())
