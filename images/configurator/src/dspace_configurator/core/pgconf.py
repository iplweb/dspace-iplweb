"""postgres/postgresql.local.env: PostgreSQL parameters set by hand (docs/database.md).

Only the db service reads it (env_file), so a change recreates db. The file
written by make db-autotune (postgres/postgresql.env) is shown, never written.
"""

import os
import re
import tempfile
from pathlib import Path

from .envfile import EnvFile

LOCAL_FILE = "postgres/postgresql.local.env"
AUTOTUNE_FILE = "postgres/postgresql.env"
PREFIX = "POSTGRESQL_CONF_"
MAX_SIZE = 64 * 1024
# Names go into postgresql.conf unquoted: the entrypoint accepts letters, digits, "_" and ".".
_NAME = re.compile(r"^POSTGRESQL_CONF_[A-Za-z0-9_.]+$")


def check(text: str) -> list[str]:
    """Errors in the text of postgresql.local.env (empty list: fine)."""
    if len(text.encode("utf-8")) > MAX_SIZE:
        return [f"too large (at most {MAX_SIZE // 1024} KiB)"]
    errors = []
    for number, line in enumerate(EnvFile.parse(text).lines, 1):
        stripped = line.raw.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if line.key is None:
            errors.append(f"line {number}: expected POSTGRESQL_CONF_<parameter>=<value>")
        elif not _NAME.match(line.key):
            errors.append(
                f"line {number}: {line.key} is not POSTGRESQL_CONF_<parameter> (letters, digits, _ and . only)"
            )
        elif "\n" in (line.value or ""):
            errors.append(f"line {number}: multi-line values are not supported")
    return errors


def parameters(text: str) -> dict[str, str]:
    return {k.removeprefix(PREFIX): v for k, v in EnvFile.parse(text).values().items() if k.startswith(PREFIX)}


class PgLocal:
    def __init__(self, project_dir: Path):
        self.project_dir = Path(project_dir)
        self.path = self.project_dir / LOCAL_FILE
        self.autotune_path = self.project_dir / AUTOTUNE_FILE
        self.changed = False

    @property
    def available(self) -> bool:
        """The stack has the postgres/ directory (the file itself is optional)."""
        return (self.project_dir / "postgres").is_dir() and not self.path.is_symlink()

    def read(self) -> str:
        return self.path.read_text(encoding="utf-8") if self.path.is_file() else ""

    def autotune(self) -> str:
        return self.autotune_path.read_text(encoding="utf-8") if self.autotune_path.is_file() else ""

    def write(self, text: str) -> list[str]:
        """Validate and write atomically (mode kept, 600 for a new file). Returns errors."""
        text = text.replace("\r\n", "\n")
        if text and not text.endswith("\n"):
            text += "\n"
        errors = check(text)
        if errors or not self.available:
            return errors or ["no postgres/ directory in the project"]
        if text == self.read():
            return []
        try:
            mode = self.path.stat().st_mode & 0o7777
        except FileNotFoundError:
            mode = 0o600
        fd, tmp = tempfile.mkstemp(prefix=".postgresql.", dir=self.path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
                f.write(text)
            os.chmod(tmp, mode)
            os.replace(tmp, self.path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise
        self.changed = True
        return []
