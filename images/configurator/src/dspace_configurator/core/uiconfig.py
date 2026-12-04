"""Parser for the DSpace UI's config.example.yml.

Values and types come from the YAML itself (PyYAML); a line scan attaches the
comments above each key and finds commented-out keys ("#ssrBaseUrl: ...").
Only scalar leaves can be set through DSPACE_* variables; arrays are listed
but flagged as not settable.
"""

import re

import yaml

from .model import FRONTEND, Setting
from .names import ui_path_to_env

_KEY_LINE = re.compile(r"^(\s*)([A-Za-z_][\w-]*)\s*:(?:\s+(.*?))?\s*$")
# Commented-out key: "#key: value" without a space after "#", so prose like
# "# NOTE: ..." is not taken for a key.
_COMMENTED_KEY = re.compile(r"^(\s*)#([A-Za-z_]\w*):(?:\s+(.*?))?\s*$")
_INLINE_COMMENT = re.compile(r"\s+#\s?(.*)$")
_MISSING = object()


def _lookup(tree, path: list[str]):
    node = tree
    for part in path:
        if not isinstance(node, dict) or part not in node:
            return _MISSING
        node = node[part]
    return node


def _scalar(value) -> tuple[str, str]:
    """(string form, type) of a YAML scalar."""
    if isinstance(value, bool):
        return ("true" if value else "false"), "boolean"
    if isinstance(value, int):
        return str(value), "integer"
    if isinstance(value, float):
        return str(value), "number"
    if value is None:
        return "", "string"
    return str(value), "string"


def _split_inline(raw: str | None) -> tuple[str, str]:
    """Split 'value # comment' (only outside quotes, good enough for this file)."""
    if not raw:
        return "", ""
    if raw[0] in "'\"":
        end = raw.find(raw[0], 1)
        if end > 0:
            match = _INLINE_COMMENT.match(raw[end + 1 :])
            return raw[: end + 1], (match.group(1) if match else "")
    match = _INLINE_COMMENT.search(raw)
    if match:
        return raw[: match.start()], match.group(1)
    return raw, ""


def parse_ui_config(text: str) -> list[Setting]:
    tree = yaml.safe_load(text) or {}
    settings: list[Setting] = []
    seen: set[str] = set()
    stack: list[tuple[int, str]] = []  # (indent, key) of open mappings
    comment: list[str] = []

    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            comment = []
            continue
        commented = _COMMENTED_KEY.match(line)
        if stripped.startswith("#") and not commented:
            comment.append(stripped.lstrip("#").strip())
            continue
        if stripped.startswith("-"):
            comment = []
            continue  # array item
        match = commented or _KEY_LINE.match(line)
        if not match:
            comment = []
            continue
        indent, key, raw = len(match.group(1)), match.group(2), match.group(3)
        while stack and stack[-1][0] >= indent:
            stack.pop()
        parents = [k for _, k in stack]
        path = parents + [key]
        dotted = ".".join(path)
        raw_value, inline = _split_inline(raw)
        description = "\n".join(c for c in comment + ([inline] if inline else []))
        comment = []

        if commented:
            if _lookup(tree, parents) is _MISSING or dotted in seen:
                continue
            try:
                value = yaml.safe_load(raw_value) if raw_value else None
            except yaml.YAMLError:
                value = raw_value
            if isinstance(value, (dict, list)):
                continue
            default, type_ = _scalar(value)
            settings.append(_setting(dotted, default, type_, description, example=True))
            seen.add(dotted)
            continue

        value = _lookup(tree, path)
        if value is _MISSING:
            continue  # inside an array of mappings, or not a real key
        if isinstance(value, dict) and value:
            stack.append((indent, key))
            continue
        if dotted in seen:
            continue
        seen.add(dotted)
        if isinstance(value, (list, dict)):
            setting = _setting(dotted, yaml.safe_dump(value, default_flow_style=True, width=10**6).strip(), "array", description)
            setting.settable = False
            setting.note = "arrays/maps cannot be set through environment variables; use a config.yml overlay"
        else:
            default, type_ = _scalar(value)
            setting = _setting(dotted, default, type_, description)
        settings.append(setting)
    return settings


def _setting(path: str, default: str, type_: str, description: str, example: bool = False) -> Setting:
    if type_ == "string" and default.startswith(("http://", "https://")):
        type_ = "url"
    return Setting(
        scope=FRONTEND,
        key=path,
        env=ui_path_to_env(path),
        default=default,
        description=description,
        group=path.split(".")[0],
        section=".".join(path.split(".")[:-1]),
        type=type_,
        example=example,
    )
