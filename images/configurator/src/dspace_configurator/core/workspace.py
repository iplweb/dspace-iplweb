"""One editing session over a project's .env: what the TUI (or a web UI) works with."""

import os
from dataclasses import replace
from pathlib import Path

from .catalog import Catalog
from .envfile import EnvFile
from .model import BACKEND, FRONTEND, STACK, Setting
from .names import is_backend_env
from .stack import Compose, affected_services, parse_env_example
from .validate import differs, validate

APPLY_FILE = ".configure-apply"  # services to recreate (docker compose up -d --no-deps)
RESTART_FILE = ".configure-restart"  # services to restart (site/ changed, configuration did not)
BACKUP_FILE = ".env.bak"

DEFAULT, SAME, CHANGED = "default", "same", "changed"


class Workspace:
    def __init__(self, project_dir: Path, catalog: Catalog | None, compose_files: list[str] | None = None):
        self.project_dir = Path(project_dir)
        self.env_path = self.project_dir / ".env"
        self.env = EnvFile.load(self.env_path)
        self.original = self.env.values()
        self.saved_changes: set[str] = set()  # keys changed by saves in this session
        self.catalog = catalog

        example_path = self.project_dir / ".env.example"
        example = parse_env_example(example_path.read_text(encoding="utf-8")) if example_path.exists() else []
        self.compose = Compose.load(self._compose_paths(compose_files))
        self.settings: dict[str, list[Setting]] = {
            STACK: self._stack(example),
            BACKEND: self._fixed(catalog.backend if catalog else [], "backend"),
            FRONTEND: self._fixed(catalog.frontend if catalog else [], "frontend"),
        }
        self.example_sections = {s.env: s.group for s in example}
        # New backend/UI keys go to the last .env.example section that shows an
        # example of the same kind ("Any other backend setting", "Any UI setting").
        self.scope_sections: dict[str, str] = {}
        for scope in (BACKEND, FRONTEND):
            envs = {s.env for s in self.settings[scope]}
            for setting in example:
                if setting.env in envs or (scope == BACKEND and is_backend_env(setting.env)):
                    self.scope_sections[scope] = setting.group
        backend_by_env = {s.env: s for s in self.settings[BACKEND]}
        for setting in self.settings[STACK]:
            source = backend_by_env.get(setting.env)
            if source is not None and not setting.description:
                setting.description = f"{source.key} ({source.group})\n{source.description}".strip()

    # --- construction ----------------------------------------------------------

    def _compose_paths(self, compose_files: list[str] | None) -> list[Path]:
        names = compose_files
        if not names:
            names = (self.env.get("COMPOSE_FILE") or "docker-compose.yml").split(os.environ.get("COMPOSE_PATH_SEPARATOR", ":"))
        return [p for p in (self.project_dir / n for n in names if n) if p.exists()]

    def _stack(self, example: list[Setting]) -> list[Setting]:
        result = []
        for setting in example:
            setting = replace(setting)
            compose_default = self.compose.defaults.get(setting.env)
            if compose_default is not None and compose_default != setting.default:
                if setting.default:
                    setting.note = f".env.example suggests: {setting.default}"
                setting.default, setting.example = compose_default, False
            setting.required = setting.env in self.compose.required
            result.append(setting)
        known = {s.env for s in result}
        result += self.compose.stack_settings(known)
        known |= {s.env for s in result}
        catalog_envs = set()
        if self.catalog:
            catalog_envs = {s.env for s in self.catalog.backend} | {s.env for s in self.catalog.frontend}
        for key in self.env.values():
            if key not in known and key not in catalog_envs:
                result.append(Setting(scope=STACK, key=key, env=key, group="Only in .env (unknown)"))
        return result

    def _fixed(self, settings: list[Setting], service: str) -> list[Setting]:
        fixed = self.compose.fixed_env(service)
        result = []
        for setting in settings:
            if setting.env in fixed:
                setting = replace(
                    setting,
                    settable=False,
                    note=f"set by docker-compose.yml for {service}: {fixed[setting.env]} (.env cannot override it)",
                )
            result.append(setting)
        return result

    # --- queries ---------------------------------------------------------------

    def current(self, setting: Setting) -> str | None:
        return self.env.get(setting.env)

    def status(self, setting: Setting) -> str:
        value = self.current(setting)
        if value is None:
            return DEFAULT
        return CHANGED if differs(setting.type, value, setting.default) else SAME

    def search(self, scope: str, text: str = "", changed_only: bool = False) -> list[Setting]:
        words = text.lower().split()
        result = []
        for setting in self.settings[scope]:
            if changed_only and self.current(setting) is None:
                continue
            if words:
                haystack = setting.search_text()
                if not all(word in haystack for word in words):
                    continue
            result.append(setting)
        return result

    def changed_keys(self) -> set[str]:
        """Keys whose value differs from the file as loaded/last saved."""
        now = self.env.values()
        return {k for k in set(now) | set(self.original) if now.get(k) != self.original.get(k)}

    @property
    def dirty(self) -> bool:
        return bool(self.changed_keys())

    # --- changes ---------------------------------------------------------------

    def set(self, setting: Setting, value: str) -> str | None:
        """Set a value. Returns an error message, or None."""
        if not setting.settable:
            return setting.note or "this setting cannot be set through .env"
        error = validate(setting.type, value)
        if error:
            return error
        section = self.example_sections.get(setting.env) or self.scope_sections.get(setting.scope)
        self.env.set(setting.env, value, section=section)
        return None

    def unset(self, setting: Setting) -> str | None:
        if setting.required:
            return "required by docker-compose.yml, cannot be unset"
        self.env.unset(setting.env)
        return None

    def save(self, backup: bool = True) -> list[str]:
        """Write .env (previous version in .env.bak unless backup=False). Returns the changed keys."""
        changed = sorted(self.changed_keys())
        if not changed:
            return []
        self.env.save(self.env_path, backup=self.project_dir / BACKUP_FILE if backup else None)
        self.saved_changes |= set(changed)
        self.original = self.env.values()
        return changed

    def reload(self) -> None:
        self.env = EnvFile.load(self.env_path)
        self.original = self.env.values()

    def services_to_recreate(self, keys=None) -> list[str]:
        return affected_services(self.saved_changes if keys is None else keys, self.compose)

    def write_apply_file(self, recreate=(), restart=()) -> list[str]:
        """Write the services to recreate to .configure-apply and those to restart
        to .configure-restart (each removed if empty). recreate/restart: extra
        services (e.g. db after postgresql.local.env, frontend after site/ changes).
        Returns the services to recreate."""
        services = self.services_to_recreate()
        wanted = set(services) | set(recreate)
        services = [name for name in self.compose.default_services if name in wanted]
        restart_only = [name for name in self.compose.default_services if name in set(restart) - wanted]
        for name, values in ((APPLY_FILE, services), (RESTART_FILE, restart_only)):
            path = self.project_dir / name
            if values:
                path.write_text(" ".join(values) + "\n", encoding="utf-8")
            else:
                path.unlink(missing_ok=True)
        return services
