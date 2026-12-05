"""The settings catalog of a DSpace release, built into the image at build time."""

import json
from pathlib import Path

from .cfgparse import parse_cfg_dir
from .model import Setting
from .uiconfig import parse_ui_config

FORMAT = 1


def build_catalog(
    cfg_dir: Path, ui_config: Path, dspace_version: str = "", stack_version: str = "", ui_defaults: Path | None = None
) -> dict:
    """ui_defaults: the frontend image's site-tools/defaults.json (UI language codes)."""
    backend = parse_cfg_dir(Path(cfg_dir))
    frontend = parse_ui_config(Path(ui_config).read_text(encoding="utf-8"))
    languages = []
    if ui_defaults is not None:
        languages = [
            {"code": lang["code"], "label": lang["label"]}
            for lang in json.loads(Path(ui_defaults).read_text(encoding="utf-8")).get("languages", [])
        ]
    return {
        "format": FORMAT,
        "dspace_version": dspace_version,
        "stack_version": stack_version,
        "backend": [s.to_dict() for s in backend],
        "frontend": [s.to_dict() for s in frontend],
        "languages": languages,
    }


def save_catalog(catalog: dict, path: Path) -> None:
    Path(path).write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


class Catalog:
    def __init__(self, data: dict):
        if data.get("format") != FORMAT:
            raise ValueError(f"unsupported catalog format {data.get('format')!r}, expected {FORMAT}")
        self.dspace_version = data.get("dspace_version", "")
        self.stack_version = data.get("stack_version", "")
        self.backend = [Setting.from_dict(s) for s in data["backend"]]
        self.frontend = [Setting.from_dict(s) for s in data["frontend"]]
        # UI languages of the release ({"code", "label"}); empty in older catalogs.
        self.languages: list[dict] = data.get("languages", [])

    @classmethod
    def load(cls, path: Path) -> "Catalog":
        return cls(json.loads(Path(path).read_text(encoding="utf-8")))
