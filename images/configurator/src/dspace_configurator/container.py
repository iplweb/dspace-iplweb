"""Running as a plain "docker run" with the project mounted at /project.

    docker run --rm -it -p 127.0.0.1:8765:8765 -v "$PWD:/project" IMAGE

- Privileges: the image starts as root only to find out who owns the mounted
  directory and become that user (uid and gid of /project), so that the files
  it writes belong to the directory's owner without a --user flag. Started
  with --user, or when the directory belongs to root (Docker Desktop, rootless
  Docker, a server directory owned by root), it stays as it is.
- The directory: an empty one (or nothing mounted) and one that is clearly not
  a dspace-iplweb checkout get a message saying what to do.
- What to print: the address with the token, the SSH tunnel for remote
  servers, and at the end the docker compose commands that apply the changes
  (the container has no Docker socket, so it cannot run them itself).
"""

import os
import shlex
from dataclasses import dataclass
from pathlib import Path

REPO_URL = "https://github.com/iplweb/dspace-iplweb.git"
DEFAULT_PORT = 8765
IMAGE = os.environ.get("CONFIGURATOR_IMAGE", "ghcr.io/iplweb/dspace-configurator:<tag>")


class PrivilegeError(Exception):
    pass


# --- privileges ---------------------------------------------------------------------------


def drop_target(euid: int, owner_uid: int, owner_gid: int) -> tuple[int, int] | None:
    """The (uid, gid) to become, or None to stay as we are.

    Only root switches, and only to an owner other than root: started with
    --user we already are someone; a root-owned directory is written as root
    (on Docker Desktop and with rootless Docker that maps to the host user)."""
    if euid != 0 or owner_uid == 0:
        return None
    return owner_uid, owner_gid


@dataclass
class Dropped:
    uid: int
    gid: int


def drop_privileges(project: Path, ops=os) -> Dropped | None:
    """Become the owner of project (see drop_target). ops: the os module, or a stand-in in tests."""
    try:
        st = ops.stat(project)
    except FileNotFoundError:
        return None  # nothing mounted there; check_project says what to do
    target = drop_target(ops.geteuid(), st.st_uid, st.st_gid)
    if target is None:
        return None
    uid, gid = target
    try:
        ops.setgroups([])
        ops.setresgid(gid, gid, gid)
        ops.setresuid(uid, uid, uid)
    except PermissionError as exc:
        raise PrivilegeError(
            f"cannot switch to uid {uid}, gid {gid} (the owner of {project}): {exc.strerror}.\n"
            "With --cap-drop ALL, add --cap-add SETUID --cap-add SETGID, or start the container "
            f"with --user {uid}:{gid}."
        ) from exc
    return Dropped(uid, gid)


# --- the project directory ------------------------------------------------------------------


def _run_command(port: int = DEFAULT_PORT) -> str:
    return f'docker run --rm -it -p 127.0.0.1:{port}:{DEFAULT_PORT} -v "$PWD:/project" {IMAGE}'


def check_project(project: Path) -> str | None:
    """None if project can be configured, else a message saying what to do."""
    project = Path(project)
    get_it = (
        "Get the stack first, then start the configurator in its directory:\n\n"
        f"    git clone {REPO_URL}\n"
        "    cd dspace-iplweb\n"
        f"    {_run_command()}\n\n"
        '(Windows PowerShell: -v "${PWD}:/project"; cmd.exe: -v "%cd%:/project".)'
    )
    if not project.is_dir():
        return f"{project} is not a directory. Mount the dspace-iplweb directory there (-v ...:{project}).\n\n{get_it}"
    if not any(project.iterdir()):
        return (
            f'{project} is empty: either nothing is mounted there (-v "$PWD:{project}" missing) '
            f"or the directory you mounted is empty.\n\n{get_it}"
        )
    markers = ("docker-compose.yml", ".env", ".env.example")
    if not any((project / name).exists() for name in markers):
        return (
            f"{project} does not look like a dspace-iplweb directory (no docker-compose.yml, .env or "
            ".env.example). Start the configurator in the directory you cloned the stack into.\n\n" + get_it
        )
    return None


# --- what to print --------------------------------------------------------------------------


def url(port: int, token: str) -> str:
    return f"http://127.0.0.1:{port}/?token={token}"


def banner(port: int, token: str, public_port: int | None, ssh_host: str = "") -> str:
    shown = public_port or port
    server = ssh_host or "you@your-server"
    lines = [
        "",
        "  DSpace configurator. Open this address in your browser:",
        "",
        f"      {url(shown, token)}",
        "",
    ]
    if public_port is None:
        lines += [
            f"  Published another host port (-p 127.0.0.1:9000:{port})? Open that port instead,",
            "  or add -e PUBLIC_PORT=9000 to have the right address printed here.",
            "",
        ]
    lines += [
        "  On a remote server: on your own computer open a tunnel,",
        f"      ssh -L {shown}:127.0.0.1:{shown} {server}",
        "  and open the address above in your local browser.",
        "",
        "  Finish in the browser, or press Ctrl-C here, to end the session.",
        "",
    ]
    return "\n".join(lines)


def apply_commands(recreate: list[str], restart: list[str]) -> list[str]:
    """The docker compose commands that apply a session's changes (run in the project directory)."""
    commands = []
    if recreate:
        commands.append("docker compose up -d --no-deps " + " ".join(shlex.quote(s) for s in recreate))
    if restart:
        commands.append("docker compose restart " + " ".join(shlex.quote(s) for s in restart))
    return commands


def wrapped_by_make() -> bool:
    """make web-configure / make configure run the container and ask to apply afterwards."""
    return os.environ.get("CONFIGURATOR_WRAPPER") == "make"


def apply_text(recreate: list[str], restart: list[str]) -> str:
    commands = apply_commands(recreate, restart)
    if not commands:
        return "Nothing to apply."
    if wrapped_by_make():
        return "To apply: " + "; ".join(commands) + " (make asks next)."
    return "\n".join(
        [
            "To apply the changes, run in the project directory (where docker-compose.yml is):",
            "",
            *(f"    {c}" for c in commands),
            "",
            "If the stack is not running, nothing needs applying: docker compose up -d starts it with the new settings.",
        ]
    )


def env_port(name: str, default: int | None) -> int | None:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        port = int(raw)
    except ValueError as exc:
        raise SystemExit(f"{name}={raw!r} is not a port number") from exc
    if not 0 < port < 65536:
        raise SystemExit(f"{name}={raw!r} is not a port number")
    return port
