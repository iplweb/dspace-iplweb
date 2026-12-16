"""The stack's own settings (.env.example) and what docker-compose.yml does with them."""

import re
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from .envfile import EnvFile, _SECTION
from .model import STACK, Setting
from .names import is_backend_env
from .validate import infer_type

# A prose block with indented assignments is an example ("Local test without a
# domain:\n#   HTTP_PORT=8088"), not the description of the next key.
_EXAMPLE_LINE = re.compile(r"^\s+[A-Za-z_]\w*=")


def parse_env_example(text: str) -> list[Setting]:
    """Settings of .env.example: active and commented-out keys, with section and comments."""
    env = EnvFile.parse(text)
    result: dict[str, Setting] = {}
    section = ""
    comment: list[str] = []
    for line in env.lines:
        stripped = line.raw.strip()
        if line.key is None:
            heading = _SECTION.match(stripped) if stripped.startswith("#") else None
            if not stripped or (heading and heading.group("title")):
                if heading:
                    section = heading.group("title")
                comment = []
            elif stripped.startswith("#"):
                comment.append(re.sub(r"^# ?", "", stripped))
            continue
        lines = [] if any(_EXAMPLE_LINE.match(c) for c in comment) else comment
        inline = re.sub(r"^\s*#\s?", "", line.suffix).strip()
        description = "\n".join(lines + ([inline] if inline else []))
        comment = []
        known = result.get(line.key)
        if known is not None and not (known.example and not line.commented):
            continue
        result[line.key] = Setting(
            scope=STACK,
            key=line.key,
            env=line.key,
            default=line.value,
            description=description or (known.description if known else ""),
            group=section,
            type=infer_type(line.key, line.value),
            example=line.commented,
        )
    return list(result.values())


# --- docker-compose.yml ----------------------------------------------------


def iter_refs(text: str):
    """Yield (name, operator, argument) for ${NAME}, ${NAME:-x}, ${NAME:?x}..., nested too. "$$" is skipped."""
    i = 0
    while i < len(text):
        if text.startswith("$$", i):
            i += 2
            continue
        if not text.startswith("${", i):
            i += 1
            continue
        depth, j = 1, i + 2
        while j < len(text) and depth:
            if text.startswith("${", j):
                depth, j = depth + 1, j + 2
                continue
            if text[j] == "}":
                depth -= 1
            j += 1
        inner = text[i + 2 : j - 1]
        match = re.match(r"([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?+])(.*))?$", inner, re.S)
        if match:
            yield match.group(1), match.group(2) or "", match.group(3) or ""
            if match.group(3):
                yield from iter_refs(match.group(3))
        i = j


def _strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for key, value in node.items():
            yield from _strings(key)
            yield from _strings(value)
    elif isinstance(node, list):
        for item in node:
            yield from _strings(item)


def _merge(base: dict, override: dict) -> dict:
    result = dict(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = _merge(result[key], value)
        else:
            result[key] = value
    return result


def _environment(service: dict) -> dict[str, str]:
    env = service.get("environment") or {}
    if isinstance(env, list):
        return dict(item.split("=", 1) if "=" in item else (item, "") for item in env)
    return {str(k): "" if v is None else str(v) for k, v in env.items()}


@dataclass
class Compose:
    services: dict[str, dict] = field(default_factory=dict)
    defaults: dict[str, str] = field(default_factory=dict)  # ${VAR:-default}
    required: set[str] = field(default_factory=set)  # ${VAR:?message}
    references: dict[str, set[str]] = field(default_factory=dict)  # VAR -> services using it

    @classmethod
    def load(cls, paths: list[Path]) -> "Compose":
        data: dict = {}
        for path in paths:
            with open(path, encoding="utf-8") as f:
                data = _merge(data, yaml.safe_load(f) or {})
        compose = cls(services=data.get("services") or {})
        for name, service in compose.services.items():
            for text in _strings(service):
                for var, op, arg in iter_refs(text):
                    compose.references.setdefault(var, set()).add(name)
                    if op in (":-", "-") and var not in compose.defaults and "${" not in arg:
                        compose.defaults[var] = arg
                    if op in (":?", "?"):
                        compose.required.add(var)
        return compose

    @property
    def default_services(self) -> list[str]:
        """Services started by a plain "docker compose up" (no profile)."""
        return [name for name, s in self.services.items() if not s.get("profiles")]

    @property
    def env_file_services(self) -> list[str]:
        """Services that read the whole .env (env_file: .env); db reads its own files."""
        return [name for name in self.default_services if _reads_dotenv(self.services[name].get("env_file"))]

    def fixed_env(self, service: str) -> dict[str, str]:
        """Variables a service gets from its "environment:" block, which wins over env_file.

        A value that refers to the variable itself (UI_INSTANCES: ${UI_INSTANCES:-2})
        still comes from .env, so it is not fixed.
        """
        result = {}
        for name, value in _environment(self.services.get(service) or {}).items():
            if not any(var == name for var, _, _ in iter_refs(value)):
                result[name] = value
        return result

    def stack_settings(self, known: set[str]) -> list[Setting]:
        """Variables used in docker-compose.yml but missing from .env.example."""
        result = []
        for var in sorted(self.references):
            if var in known or var in ("UID", "GID"):
                continue
            default = self.defaults.get(var)
            result.append(
                Setting(
                    scope=STACK,
                    key=var,
                    env=var,
                    default=default,
                    description="Used in docker-compose.yml by: " + ", ".join(sorted(self.references[var])),
                    group="Other (docker-compose.yml)",
                    type=infer_type(var, default),
                    required=var in self.required,
                )
            )
        return result


# --- which services to recreate ---------------------------------------------

# Keys that change every service (or the network, project, images).
_ALL = {"DSPACE_PUBLIC_URL", "DSPACE_NET_SUBNET", "COMPOSE_FILE", "COMPOSE_PROFILES", "COMPOSE_PROJECT_NAME", "IMAGE_REGISTRY"}
_PREFIX_RULES = (
    (("CRON_",), ("cron", "cron-auth")),
    (("MCP_",), ("mcp",)),
    # POSTGRESQL_CONF_* live in postgres/postgresql*.env, not in .env.
    (("DB_", "POSTGRES_"), ("db",)),
    (("CADDY_", "HTTP_PORT", "HTTPS_PORT"), ("proxy",)),
    # Error reporting (docs/error-reporting.md): the REST API and the CLI (cron)
    # read the backend DSN, the UI (browser + SSR) the frontend one, both the rest.
    (("BACKUP_", "HEALTHCHECKS_"), ("backup",)),
    (("SENTRY_DSN_BACKEND",), ("backend", "cron", "backup")),
    # frontend and plain are the two web interfaces (FRONTEND picks the one that
    # runs; recreating the other is a no-op, it has no replica).
    (("SENTRY_DSN_FRONTEND",), ("frontend", "plain")),
    (("SENTRY_",), ("backend", "cron", "frontend", "plain", "backup")),
    (("DSPACE_", "UI_"), ("frontend", "plain")),
    # Handles internal only: the plain interface, and the e-mails of the REST
    # API and the CLI (site-env.sh; docs/handle-server.md#handles-internal-only).
    (("HANDLE_INTERNAL_ONLY",), ("backend", "cron", "plain")),
    # Abstracts in result lists: only the plain interface reads it
    # (docs/frontend.md#abstracts-in-result-lists).
    (("HIDE_RESULT_ABSTRACTS",), ("plain",)),
    # Default order of community and collection pages: only the plain
    # interface reads it (docs/frontend.md#order-of-community-and-collection-pages).
    (("COLLECTION_SORT",), ("plain",)),
    # Views of search results: only the plain interface reads them
    # (docs/frontend.md#views-of-search-results).
    (("SEARCH_VIEWS", "COVERS_COLUMNS", "COVERS_COLUMNS_DEFAULT"), ("plain",)),
    # Text of the OIDC login button: only the plain interface reads it
    # (docs/frontend.md#text-of-the-oidc-login-button).
    (("LOGIN_LABEL_OIDC",), ("plain",)),
    # Versions in the footer credit: only the plain interface reads it
    # (docs/frontend.md#versions-in-the-footer).
    (("CREDIT_VERSIONS",), ("plain",)),
    # The portal's home page editor and the Solr of its counters: only the
    # plain interface reads them (docs/frontend.md#home-page-editor).
    (("PORTAL_EDITOR", "PORTAL_SOLR"), ("plain",)),
)


def _reads_dotenv(env_file) -> bool:
    if not env_file:
        return False
    entries = env_file if isinstance(env_file, list) else [env_file]
    paths = [e.get("path") if isinstance(e, dict) else e for e in entries]
    return any(str(p).strip().removeprefix("./") == ".env" for p in paths if p)


def services_for_key(key: str, compose: Compose) -> set[str]:
    existing = set(compose.default_services)
    if key in _ALL:
        return existing
    result = set(compose.references.get(key, ()))
    if is_backend_env(key):
        result |= {"backend", "cron"}
        if key.startswith("handle__P__"):
            result.add("handle")  # the handle server reads the prefix too
    else:
        for prefixes, services in _PREFIX_RULES:
            if key.startswith(prefixes):
                result |= set(services)
                break
    result &= existing
    return result or set(compose.env_file_services)


def affected_services(keys, compose: Compose) -> list[str]:
    """Services to recreate after the given keys changed, in docker-compose.yml order."""
    wanted: set[str] = set()
    for key in keys:
        wanted |= services_for_key(key, compose)
    return [name for name in compose.default_services if name in wanted]
