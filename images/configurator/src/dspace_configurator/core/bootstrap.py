"""A new installation's configuration, as make init creates it: .env from .env.example
with generated secrets, site/ from site.example/.

The project's own .env.example and site.example/ are used when they are there;
otherwise the copies bundled in the image (the same release), so that the
configurator works in a directory that has nothing yet but docker-compose.yml.
"""

import os
import platform
import re
import secrets
import shutil
from dataclasses import dataclass, field
from pathlib import Path

ENV_EXAMPLE = ".env.example"
SITE_EXAMPLE = "site.example"
BUNDLED = Path(os.environ.get("CONFIGURATOR_BUNDLED", "/app/stack"))

# The secrets make init generates: name -> number of random bytes (hex-encoded, twice as many characters).
SECRETS = {
    "POSTGRES_PASSWORD": 24,
    "CRON_ADMIN_PASSWORD": 12,
    "CRON_SECRET_KEY": 32,
    "MCP_SECRET_KEY": 32,
    "TWO_FACTOR_KEY": 32,
}


class BootstrapError(Exception):
    pass


def host_is_arm64(machine: str | None = None) -> bool:
    """Is this an arm64 host? The configurator runs as a native image (amd64 or
    arm64), so the machine it sees is the host's. dspace-plain-frontend is
    published for amd64 only, so arm64 hosts need FRONTEND=angular."""
    return (machine if machine is not None else platform.machine()).lower() in ("aarch64", "arm64")


@dataclass
class Created:
    env: Path
    secrets: list[str] = field(default_factory=list)  # the secrets filled in
    site: Path | None = None  # site/ created from site.example/ (None: it was there already)
    bundled: bool = False  # the image's .env.example was used, not the project's
    angular_on_arm64: bool = False  # FRONTEND=plain of .env.example became angular (arm64 host)


def example_sources(project: Path, bundled: Path | None = None) -> tuple[Path | None, Path | None, bool]:
    """(.env.example, site.example/, from_the_image) to create the configuration from."""
    bundled = bundled or BUNDLED
    env = project / ENV_EXAMPLE
    from_image = False
    if not env.is_file():
        env, from_image = bundled / ENV_EXAMPLE, True
    site = project / SITE_EXAMPLE
    if not site.is_dir():
        site = bundled / SITE_EXAMPLE
    return (env if env.is_file() else None), (site if site.is_dir() else None), from_image


def fill_secrets(text: str, token_hex=secrets.token_hex) -> tuple[str, list[str]]:
    """Empty secret lines (NAME= with nothing after it) get a random value."""
    filled = []

    def replace(match: re.Match) -> str:
        filled.append(match[1])
        return f"{match[1]}={token_hex(SECRETS[match[1]])}"

    pattern = re.compile(r"^(" + "|".join(SECRETS) + r")=$", re.MULTILINE)
    return pattern.sub(replace, text), filled


def init_project(project: Path, bundled: Path | None = None) -> Created:
    """Create .env (mode 600) and, if missing, site/. Refuses to overwrite an existing .env."""
    project = Path(project)
    env_path = project / ".env"
    if env_path.exists():
        raise BootstrapError(f"{env_path} already exists, not touching it")
    env_example, site_example, from_image = example_sources(project, bundled)
    if env_example is None:
        raise BootstrapError(f"no {ENV_EXAMPLE} in {project} nor in the image")
    text, filled = fill_secrets(env_example.read_text(encoding="utf-8"))
    arm64 = False
    if host_is_arm64():
        text, n = re.subn(r"(?m)^FRONTEND=plain$", "FRONTEND=angular", text)
        arm64 = n > 0
    try:
        fd = os.open(env_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError as exc:  # created meanwhile (a second browser tab)
        raise BootstrapError(f"{env_path} already exists, not touching it") from exc
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    os.chmod(env_path, 0o600)  # whatever the umask
    created = Created(env=env_path, secrets=filled, bundled=from_image, angular_on_arm64=arm64)
    site = project / "site"
    if site_example is not None and not site.exists():
        shutil.copytree(site_example, site)
        created.site = site
    return created
