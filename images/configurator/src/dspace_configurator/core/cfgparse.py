"""Parser for DSpace backend configuration files (dspace.cfg, modules/*.cfg).

The files are Apache Commons Configuration properties: "key = value", "#" comments,
"\\" at the end of a line continues the value, a repeated key adds a value (list).
Besides active keys we collect commented-out ones ("#key = value"), which DSpace
uses for optional settings and examples, together with the comment block above.
"""

import re
from pathlib import Path

from .model import BACKEND, Setting
from .names import cfg_to_env
from .validate import infer_type

_KEY = r"[A-Za-z0-9_][A-Za-z0-9_.\-\[\]/]*"
_ACTIVE = re.compile(rf"^\s*({_KEY})\s*=\s?(.*)$")
# A commented-out key must contain a dot, otherwise prose like "# default = 30" matches.
_COMMENTED = re.compile(rf"^\s*#+\s*({_KEY}\.{_KEY})\s*=\s?(.*)$")
_BANNER = re.compile(r"^#[-=#]{3,}\s*([A-Za-z][^#]*?)\s*[-=#]{3,}#?\s*$")
_HASH_HEADING = re.compile(r"^#{2,}\s*([A-Za-z][^#]*?)\s*#*\s*$")
_RULE = re.compile(r"^#[-=#\s]*$")
_SKIP_KEYS = {"include"}


def _continues(text: str) -> bool:
    """A line continues if it ends with an odd number of backslashes."""
    stripped = text.rstrip()
    count = len(stripped) - len(stripped.rstrip("\\"))
    return count % 2 == 1


def _strip_comment_marker(line: str) -> str:
    """Drop the leading "#" and the right border of boxed comments ("...   #")."""
    return re.sub(r"\s{2,}#$", "", re.sub(r"^\s*#+ ?", "", line.rstrip()))


def _join(first: str, rest: list[str]) -> str:
    parts = [first.rstrip()[:-1].rstrip()]
    for part in rest:
        part = part.strip()
        parts.append(part[:-1].rstrip() if _continues(part) else part)
    return " ".join(p for p in parts if p)


def parse_cfg(text: str, source: str) -> list[Setting]:
    """Parse one .cfg file. Returns settings in file order (one per key)."""
    lines = text.splitlines()
    settings: dict[str, Setting] = {}
    comment: list[str] = []
    section = ""
    last: Setting | None = None  # previous key, for adjacent keys sharing a comment
    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        i += 1
        if not stripped:
            comment, last = [], None
            continue
        if stripped.startswith("#"):
            heading = _BANNER.match(stripped) or _HASH_HEADING.match(stripped)
            if heading and not _COMMENTED.match(stripped):
                name = heading.group(1).strip(" -=#")
                section = name.title() if name.isupper() else name
                comment, last = [], None
                continue
            if _RULE.match(stripped):
                comment.append("")
                continue
            match = _COMMENTED.match(stripped)
            if match:
                key, value = match.groups()
                if _continues(value):
                    rest = []
                    while i < len(lines) and lines[i].strip().startswith("#"):
                        nxt = _strip_comment_marker(lines[i])
                        rest.append(nxt)
                        i += 1
                        if not _continues(nxt):
                            break
                    value = _join(value, rest)
                _add(settings, key, value.strip(), True, comment, section, source, None)
                comment, last = [], None
                continue
            comment.append(_strip_comment_marker(stripped))
            continue
        match = _ACTIVE.match(line)
        if not match:
            continue  # not a key line (should not happen in DSpace files)
        key, value = match.groups()
        if _continues(value):
            rest = []
            while i < len(lines):
                nxt = lines[i]
                rest.append(nxt)
                i += 1
                if not _continues(nxt):
                    break
            value = _join(value, rest)
        if key in _SKIP_KEYS:
            comment = []
            continue
        last = _add(settings, key, value.strip(), False, comment, section, source, last)
        comment = []
    return list(settings.values())


def _description(comment: list[str]) -> str:
    text = "\n".join(comment).strip("\n")
    return re.sub(r"\n{3,}", "\n\n", text)


def _add(settings, key, value, commented, comment, section, source, last) -> Setting:
    description = _description(comment)
    existing = settings.get(key)
    if existing is not None:
        if commented:
            return existing  # another example of a key we already know
        if existing.example:
            # The active line wins over an earlier commented example.
            existing.example = False
            existing.default = value
            existing.values = []
        else:
            if not existing.values:
                existing.values = [existing.default or ""]
            existing.values.append(value)
            existing.default = ", ".join(existing.values)
        if description and not existing.description:
            existing.description = description
        return existing
    if not description and last is not None:
        description = last.description  # e.g. dspace.shortname right below dspace.name
    setting = Setting(
        scope=BACKEND,
        key=key,
        env=cfg_to_env(key),
        default=value,
        description=description,
        group=source,
        section=section,
        type=infer_type(key, value),
        example=commented,
    )
    settings[key] = setting
    return setting


def parse_cfg_dir(config_dir: Path) -> list[Setting]:
    """dspace.cfg, then modules/**/*.cfg (sorted), then local.cfg overriding defaults."""
    config_dir = Path(config_dir)
    files = [config_dir / "dspace.cfg"]
    files += sorted((config_dir / "modules").rglob("*.cfg"))
    result: dict[str, Setting] = {}
    for path in files:
        source = path.relative_to(config_dir).as_posix()
        for setting in parse_cfg(path.read_text(encoding="utf-8"), source):
            known = result.get(setting.key)
            # First definition wins (dspace.cfg before modules), but an active
            # key replaces a commented-out example found earlier.
            if known is None or (known.example and not setting.example):
                result[setting.key] = setting
    local = config_dir / "local.cfg"
    if local.exists():
        for setting in parse_cfg(local.read_text(encoding="utf-8"), "local.cfg"):
            if setting.example:
                continue
            if setting.key in result:
                target = result[setting.key]
                target.default, target.values, target.example = setting.default, setting.values, False
                target.note = "default from the image's local.cfg"
            else:
                result[setting.key] = setting
    return list(result.values())
