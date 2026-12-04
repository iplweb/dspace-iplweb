"""The setting model shared by all sources (stack, backend, frontend)."""

from dataclasses import asdict, dataclass, field

STACK = "stack"
BACKEND = "backend"
FRONTEND = "frontend"
SCOPES = (STACK, BACKEND, FRONTEND)


@dataclass
class Setting:
    scope: str  # STACK, BACKEND or FRONTEND
    key: str  # dspace.cfg key, config.yml path or (stack) the variable name
    env: str  # environment variable written to .env
    default: str | None = None  # None: no default known
    description: str = ""
    group: str = ""  # file (backend), top-level section (frontend), .env.example section (stack)
    section: str = ""  # heading inside the file, if detectable
    type: str = "string"  # string, boolean, integer, number, url, email, array
    example: bool = False  # default comes from a commented-out line (example, not active)
    values: list[str] = field(default_factory=list)  # repeated cfg key: all values
    settable: bool = True  # False: cannot be set through the environment (arrays)
    note: str = ""  # why not settable, or other remarks
    required: bool = False  # compose fails without it (${VAR:?...})

    def to_dict(self) -> dict:
        data = asdict(self)
        # Keep the catalog small: drop empty/default fields.
        defaults = Setting(scope="", key="", env="")
        return {k: v for k, v in data.items() if k in ("scope", "key", "env") or v != getattr(defaults, k)}

    @classmethod
    def from_dict(cls, data: dict) -> "Setting":
        return cls(**data)

    def search_text(self) -> str:
        return f"{self.key}\n{self.env}\n{self.group}\n{self.section}\n{self.description}".lower()
