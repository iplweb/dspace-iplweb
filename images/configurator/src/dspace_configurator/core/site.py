"""The site/ directory (docs/site.md): known files, validation, safe writes.

Only the files of the documented layout can be written or removed ("slots");
a file name is accepted only if it matches its slot's pattern, so no path from
a client ever reaches the file system unchecked. Used by the web configurator;
the rules mirror images/frontend/site/apply-site.js and the backend's licence
lookup.
"""

import json
import os
import re
import shutil
import struct
import tempfile
from dataclasses import dataclass
from pathlib import Path

import yaml

KiB, MiB = 1024, 1024 * 1024

IMAGE, LICENCE, HTML, JSON_, CSS, YAML_ = "image", "licence", "html", "json", "css", "yaml"
FRONTEND_SERVICES = ("frontend",)
BACKEND_SERVICES = ("backend", "cron")

# dspace-angular language codes (pl, en, pt-BR, sr-lat, ...); licence files
# follow Java locales (default_pt_BR.license), so "_" is accepted there.
LANG = r"[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?"
LICENCE_LANG = r"[a-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})?"
NAME = r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}"

CMS_NOTE = (
    "This file is only the initial text: a DSpace administrator can change it later "
    "in the UI (Edit CMS metadata, field {field}), and what is saved there wins."
)


@dataclass(frozen=True)
class Slot:
    id: str
    title: str
    dir: str  # under site/
    template: str  # file name; {ext}, {lang} or {name} are filled in
    kind: str
    max_size: int
    services: tuple[str, ...]
    help: str
    exts: tuple[str, ...] = ()  # values of {ext}
    exclusive: bool = False  # one file only: writing one variant removes the others
    lang_pattern: str = LANG

    @property
    def param(self) -> str | None:
        for name in ("ext", "lang", "name"):
            if "{" + name + "}" in self.template:
                return name
        return None

    @property
    def regex(self) -> re.Pattern:
        pattern = re.escape(self.template)
        pattern = pattern.replace(r"\{ext\}", "(?P<ext>" + "|".join(map(re.escape, self.exts)) + ")")
        pattern = pattern.replace(r"\{lang\}", f"(?P<lang>{self.lang_pattern})")
        pattern = pattern.replace(r"\{name\}", f"(?P<name>{NAME})")
        return re.compile(pattern)

    def filename(self, value: str = "") -> str:
        param = self.param
        return self.template.replace("{" + param + "}", value) if param else self.template

    @property
    def editable_as_text(self) -> bool:
        return self.kind != IMAGE


SLOTS: tuple[Slot, ...] = (
    Slot(
        "logo",
        "Logo",
        "branding",
        "logo.{ext}",
        IMAGE,
        2 * MiB,
        FRONTEND_SERVICES,
        "Replaces the DSpace logo in the header. SVG is best; a PNG/JPEG/WebP of about "
        "2-3x the displayed height (50 px by default) stays sharp on high-density screens.",
        exts=("svg", "png", "jpg", "jpeg", "webp", "gif"),
        exclusive=True,
    ),
    Slot(
        "favicon-svg",
        "Favicon (SVG)",
        "branding",
        "favicon.svg",
        IMAGE,
        1 * MiB,
        FRONTEND_SERVICES,
        "The browser icon current browsers use. Without it, the PNG or ICO below is used.",
    ),
    Slot(
        "favicon-png",
        "Favicon (PNG)",
        "branding",
        "favicon.png",
        IMAGE,
        1 * MiB,
        FRONTEND_SERVICES,
        "Square, 512x512 recommended. Also becomes the Apple touch icon and the Android icons.",
    ),
    Slot(
        "favicon-ico",
        "Favicon (ICO)",
        "branding",
        "favicon.ico",
        IMAGE,
        1 * MiB,
        FRONTEND_SERVICES,
        "For browsers without SVG icons (Safari).",
    ),
    Slot(
        "banner",
        "Home page banner",
        "branding",
        "banner.{ext}",
        IMAGE,
        8 * MiB,
        FRONTEND_SERVICES,
        "The photo behind the home page news, about 2000x600 px. The text over it is "
        "edited by administrators in the UI (Edit CMS metadata, dspace.cms.home-news).",
        exts=("jpg", "jpeg", "webp"),
        exclusive=True,
    ),
    Slot(
        "licence",
        "Deposit licence (default)",
        "license",
        "default.license",
        LICENCE,
        512 * KiB,
        BACKEND_SERVICES,
        "Plain text the submitter accepts in the last step of a submission; used for "
        "languages without their own file. "
        + CMS_NOTE.format(field="dspace.cms.deposit-license")
        + " Have the text reviewed by your institution.",
    ),
    Slot(
        "licence-lang",
        "Deposit licence (one language)",
        "license",
        "default_{lang}.license",
        LICENCE,
        512 * KiB,
        BACKEND_SERVICES,
        "Plain text, for submitters using this UI language. " + CMS_NOTE.format(field="dspace.cms.deposit-license"),
        lang_pattern=LICENCE_LANG,
    ),
    Slot(
        "privacy",
        "Privacy statement",
        "texts",
        "privacy.{lang}.html",
        HTML,
        512 * KiB,
        FRONTEND_SERVICES,
        "HTML fragment (paragraphs, <h2>, lists, links) shown at /info/privacy. "
        + CMS_NOTE.format(field="dspace.cms.privacy-statement"),
    ),
    Slot(
        "end-user-agreement",
        "End user agreement",
        "texts",
        "end-user-agreement.{lang}.html",
        HTML,
        512 * KiB,
        FRONTEND_SERVICES,
        "HTML fragment shown at /info/end-user-agreement. " + CMS_NOTE.format(field="dc.rights"),
    ),
    Slot(
        "css",
        "Custom CSS",
        "css",
        "{name}.css",
        CSS,
        1 * MiB,
        FRONTEND_SERVICES,
        "Appended to the theme stylesheet, files in name order. Most colours and sizes "
        "are CSS variables in :root (see the template).",
    ),
    Slot(
        "i18n",
        "Translation overrides",
        "i18n",
        "{lang}.json",
        JSON_,
        2 * MiB,
        FRONTEND_SERVICES,
        'A JSON object of translation keys and texts, {"key": "text"}, merged over the '
        "built-in translations of that language.",
    ),
    Slot(
        "ui-config",
        "UI configuration",
        "ui",
        "config.yml",
        YAML_,
        256 * KiB,
        FRONTEND_SERVICES,
        "Extra settings in the format of dspace-angular's config.yml, for what .env "
        "cannot express (lists such as themes). DSPACE_* variables in .env still win.",
    ),
)
SLOTS_BY_ID = {slot.id: slot for slot in SLOTS}

CONTENT_TYPES = {
    "svg": "image/svg+xml",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "gif": "image/gif",
    "ico": "image/vnd.microsoft.icon",
}


class SiteError(ValueError):
    """A rejected file name or content; the message is meant for the user."""


@dataclass
class Check:
    errors: list[str]
    warnings: list[str]
    info: str = ""  # e.g. image dimensions

    @property
    def ok(self) -> bool:
        return not self.errors


# --- content checks ------------------------------------------------------------


def image_size(data: bytes) -> tuple[int, int] | None:
    """(width, height) of a PNG, GIF, JPEG or WebP image, or None."""
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        return struct.unpack(">II", data[16:24])
    if data[:4] == b"GIF8" and len(data) >= 10:
        return struct.unpack("<HH", data[6:10])
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP" and len(data) >= 30:
        chunk = data[12:16]
        if chunk == b"VP8 ":
            w, h = struct.unpack("<HH", data[26:30])
            return w & 0x3FFF, h & 0x3FFF
        if chunk == b"VP8L":
            bits = struct.unpack("<I", data[21:25])[0]
            return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
        if chunk == b"VP8X":
            return int.from_bytes(data[24:27], "little") + 1, int.from_bytes(data[27:30], "little") + 1
        return None
    if data[:2] == b"\xff\xd8":
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
                i += 2
                continue
            length = struct.unpack(">H", data[i + 2 : i + 4])[0]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                h, w = struct.unpack(">HH", data[i + 5 : i + 9])
                return w, h
            i += 2 + length
    return None


_SVG_START = re.compile(
    rb"^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--.*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?(?:<!--.*?-->\s*)*<svg[\s>]", re.S | re.I
)
_SVG_ACTIVE = re.compile(rb"<script|<foreignObject|\son[a-z]+\s*=|javascript:|<!ENTITY", re.I)
_MAGIC = {
    "png": lambda d: d[:8] == b"\x89PNG\r\n\x1a\n",
    "jpg": lambda d: d[:3] == b"\xff\xd8\xff",
    "jpeg": lambda d: d[:3] == b"\xff\xd8\xff",
    "gif": lambda d: d[:6] in (b"GIF87a", b"GIF89a"),
    "webp": lambda d: d[:4] == b"RIFF" and d[8:12] == b"WEBP",
    "ico": lambda d: d[:4] == b"\x00\x00\x01\x00",
}
_HTML_TAG = re.compile(r"<\s*/?\s*[A-Za-z][^>]*>")
_HTML_ACTIVE = re.compile(r"<\s*(script|style|iframe|object|embed)\b|\son[a-z]+\s*=|javascript:", re.I)
_HTML_DOCUMENT = re.compile(r"<\s*(html|head|body)\b", re.I)


def _text(data: bytes, errors: list[str]) -> str | None:
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        errors.append(f"not UTF-8 text (byte {exc.start})")
        return None


def check_content(slot: Slot, filename: str, data: bytes, known_languages: list[str] | None = None) -> Check:
    """Validate a file for a slot. known_languages: UI language codes, if known."""
    errors: list[str] = []
    warnings: list[str] = []
    info = ""
    match = slot.regex.fullmatch(filename)
    if not match:
        return Check([f"{filename!r} is not a valid name here (expected {slot.template})"], [])
    if len(data) > slot.max_size:
        errors.append(f"too large: {len(data) // 1024} KiB, at most {slot.max_size // 1024} KiB")
    if not data:
        errors.append("the file is empty")
    lang = match.groupdict().get("lang")
    if lang and known_languages:
        known = {code.lower() for code in known_languages}
        normalized = lang.replace("_", "-").lower()
        # The UI matches language codes exactly; Java locales also fall back to the language.
        if normalized not in known and not (slot.kind == LICENCE and normalized.split("-")[0] in known):
            message = f"unknown language code {lang!r} (DSpace UI languages: {', '.join(known_languages)})"
            # The UI ignores unknown languages; the backend may still use a licence.
            (warnings if slot.kind == LICENCE else errors).append(message)
    if errors:
        return Check(errors, warnings)

    if slot.kind == IMAGE:
        ext = filename.rsplit(".", 1)[-1].lower()
        if ext == "svg":
            if not _SVG_START.match(data[:4096]):
                errors.append("not an SVG image (no <svg> element at the start)")
            elif _SVG_ACTIVE.search(data):
                errors.append("SVG with scripts, event handlers, embedded HTML or entities is not accepted")
        elif not _MAGIC[ext](data):
            errors.append(f"the content is not a {ext.upper()} image (wrong file type or extension)")
        else:
            size = image_size(data)
            if size:
                info = f"{size[0]}x{size[1]} px"
                if slot.id == "banner" and size[0] < 1200:
                    warnings.append(f"only {size[0]} px wide; about 2000 px is recommended")
                if slot.id == "favicon-png" and size[0] != size[1]:
                    warnings.append("not square")
        return Check(errors, warnings, info)

    text = _text(data, errors)
    if text is None:
        return Check(errors, warnings)
    if "\x00" in text:
        errors.append("contains NUL bytes: not a text file")
        return Check(errors, warnings)
    if slot.kind == LICENCE:
        if _HTML_TAG.search(text):
            warnings.append("looks like HTML: the licence is plain text, submitters see tags as written")
    elif slot.kind == HTML:
        if _HTML_DOCUMENT.search(text):
            warnings.append("a fragment is expected (paragraphs, headings, lists), not a whole HTML document")
        if _HTML_ACTIVE.search(text):
            warnings.append("scripts, styles, frames and event attributes are removed when the page is shown")
        if re.search(r"\[[^\]\n]{2,60}\]", text):
            warnings.append("contains [placeholders] from the template: fill them in")
    elif slot.kind == JSON_:
        try:
            value = json.loads(text)
        except json.JSONDecodeError as exc:
            errors.append(f"invalid JSON: {exc.msg} (line {exc.lineno}, column {exc.colno})")
        else:
            if not isinstance(value, dict) or not all(isinstance(v, str) for v in value.values()):
                errors.append('must be a JSON object of "key": "text" pairs')
            else:
                info = f"{len(value)} translation(s)"
    elif slot.kind == YAML_:
        try:
            value = yaml.safe_load(text)
        except yaml.YAMLError as exc:
            errors.append("invalid YAML: " + str(exc).replace("\n", " "))
        else:
            if value is not None and not isinstance(value, dict):
                errors.append("must be a YAML mapping (key: value), like config.yml")
    elif slot.kind == CSS:
        if text.count("{") != text.count("}"):
            warnings.append("unbalanced { } braces")
    return Check(errors, warnings, info)


# --- the directory ---------------------------------------------------------------


@dataclass
class SiteFile:
    slot: Slot
    name: str  # file name inside slot.dir
    size: int
    param: str = ""  # the {ext}/{lang}/{name} part

    @property
    def path(self) -> str:
        return f"{self.slot.dir}/{self.name}"


class SiteDir:
    """Reads and writes the known files of a site/ directory."""

    def __init__(self, root: Path, backup_dir: Path | None = None, example_dir: Path | None = None):
        self.root = Path(root)
        self.backup_dir = Path(backup_dir) if backup_dir else None
        self.example_dir = Path(example_dir) if example_dir else None
        self.changes: dict[str, str] = {}  # path -> "written" / "removed", this session

    @property
    def exists(self) -> bool:
        return self.root.is_dir()

    # --- paths -----------------------------------------------------------------

    def resolve(self, slot: Slot, name: str) -> Path:
        """The path of a file of a slot; SiteError if the name is not allowed."""
        if not isinstance(name, str) or not slot.regex.fullmatch(name):
            raise SiteError(f"{name!r} is not a valid file name for {slot.title} (expected {slot.template})")
        directory = self.root / slot.dir
        if directory.is_symlink() or (directory.exists() and not directory.is_dir()):
            raise SiteError(f"site/{slot.dir} is not a plain directory")
        path = directory / name
        if path.is_symlink():
            raise SiteError(f"site/{slot.dir}/{name} is a symbolic link; change it by hand")
        if path.exists() and not path.is_file():
            raise SiteError(f"site/{slot.dir}/{name} is not a regular file")
        return path

    def slot_files(self, slot: Slot) -> list[SiteFile]:
        directory = self.root / slot.dir
        if not directory.is_dir() or directory.is_symlink():
            return []
        result = []
        for entry in sorted(directory.iterdir()):
            match = slot.regex.fullmatch(entry.name)
            if match and entry.is_file() and not entry.is_symlink():
                param = next((v for v in match.groupdict().values() if v), "")
                result.append(SiteFile(slot, entry.name, entry.stat().st_size, param))
        return result

    def find(self, path: str) -> SiteFile | None:
        """The SiteFile for "dir/name", only if it is a known, existing file."""
        directory, _, name = path.partition("/")
        for slot in SLOTS:
            if slot.dir == directory and slot.regex.fullmatch(name):
                return next((f for f in self.slot_files(slot) if f.name == name), None)
        return None

    def read(self, slot: Slot, name: str) -> bytes:
        return self.resolve(slot, name).read_bytes()

    def template(self, slot: Slot, name: str) -> str | None:
        """Text of the .example template for a file, from site/ or site.example/."""
        for base in (self.root, self.example_dir):
            if base is None:
                continue
            candidate = base / slot.dir / (name + ".example")
            if candidate.is_file() and not candidate.is_symlink():
                return candidate.read_text(encoding="utf-8")
        return None

    def templates(self, slot: Slot) -> dict[str, str]:
        """name -> text of every .example template of a slot (e.g. privacy.pl.html)."""
        result = {}
        for base in (self.example_dir, self.root):
            directory = base / slot.dir if base else None
            if directory is None or not directory.is_dir():
                continue
            for entry in sorted(directory.glob("*.example")):
                name = entry.name.removesuffix(".example")
                if slot.regex.fullmatch(name) and entry.is_file() and not entry.is_symlink():
                    result[name] = entry.read_text(encoding="utf-8")
        return result

    # --- changes ---------------------------------------------------------------

    def _backup(self, path: Path) -> None:
        if self.backup_dir is None or not path.exists():
            return
        target = self.backup_dir / path.relative_to(self.root)
        if target.exists():
            return  # keep the state from before this session
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)

    def write(self, slot: Slot, name: str, data: bytes, known_languages: list[str] | None = None) -> Check:
        """Validate and write a file atomically. Nothing is written if there are errors."""
        path = self.resolve(slot, name)
        check = check_content(slot, name, data, known_languages)
        if not check.ok:
            return check
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
        siblings = [f for f in self.slot_files(slot) if f.name != name] if slot.exclusive else []
        self._backup(path)
        fd, tmp = tempfile.mkstemp(prefix=".upload.", dir=path.parent)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
            # The containers read site/ as other users: world-readable.
            os.chmod(tmp, 0o644)
            os.replace(tmp, path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise
        self.changes[f"{slot.dir}/{name}"] = "written"
        for sibling in siblings:
            self.remove(slot, sibling.name)
        return check

    def remove(self, slot: Slot, name: str) -> bool:
        path = self.resolve(slot, name)
        if not path.exists():
            return False
        self._backup(path)
        path.unlink()
        key = f"{slot.dir}/{name}"
        self.changes[key] = "removed"
        return True

    def services_to_restart(self) -> list[str]:
        """Services that read the changed files (in no particular order)."""
        services: set[str] = set()
        for path in self.changes:
            directory = path.split("/", 1)[0]
            for slot in SLOTS:
                if slot.dir == directory:
                    services |= set(slot.services)
        return sorted(services)


def site_root(project_dir: Path, site_dir: str | None, override: Path | None = None) -> Path:
    """The site/ directory: SITE_DIR from .env (relative to the project), default ./site.

    override: where an absolute SITE_DIR is mounted inside the container.
    """
    if override is not None:
        return Path(override)
    if not site_dir:
        return Path(project_dir) / "site"
    path = Path(site_dir)
    return path if path.is_absolute() else Path(project_dir) / path
