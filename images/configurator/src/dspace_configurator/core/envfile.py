"""Round-trip editor for the stack's .env file, as Docker Compose reads it.

Compose's dotenv rules (checked against docker compose v2/v5):
- unquoted: surrounding whitespace trimmed, " #" starts a comment, "$$" is a
  literal "$", "${VAR}" is interpolated, backslashes are literal;
- 'single quoted': literal, nothing is interpolated or unescaped;
- "double quoted": \\n \\t \\" \\\\ \\$ escapes, "$$" -> "$", "${VAR}" interpolated,
  may span lines.

Every line keeps its exact original text; only lines that are set or unset are
rewritten. Values are handled decoded (what the container sees), except that
compose references written as ${UPPER_CASE} are kept as references.

"Unset" comments the active line out ("# KEY=value"): the default then applies
and the line stays where it was as an example. "Set" reuses such a commented-out
line ("#KEY=" or "# KEY=") if there is one, otherwise appends the key under its
.env.example section (when known and present) or under a
"# --- Set by make configure ---" section at the end.
"""

import os
import re
import shutil
import tempfile
from dataclasses import dataclass
from pathlib import Path

MANAGED_SECTION = "Set by make configure"

_KEY = r"[A-Za-z_][A-Za-z0-9_.\-]*"
_ACTIVE = re.compile(rf"^(?P<lead>[ \t]*(?:export[ \t]+)?)(?P<key>{_KEY})[ \t]*=[ \t]*(?P<rest>.*)$", re.S)
# Commented-out assignment: "#KEY=..." or "# KEY=..." (one space at most, so
# indented examples inside prose, "#   KEY=...", are not treated as slots).
_COMMENTED = re.compile(rf"^#[ ]?(?P<lead>(?:export[ \t]+)?)(?P<key>{_KEY})=(?P<rest>.*)$", re.S)
_SECTION = re.compile(r"^#\s*---\s*(?P<title>.*?)\s*-*\s*$")
# A compose variable reference kept as is when writing: ${NAME}, ${NAME:-x}, ${NAME:?x} ...
_REFERENCE = re.compile(r"\$\{[A-Z_][A-Z0-9_]*(?:[:?+\-][^}]*)?\}")
_DQ_ESCAPES = {"n": "\n", "t": "\t", "r": "\r", '"': '"', "\\": "\\", "$": "$"}


@dataclass
class EnvLine:
    raw: str  # exact text, including the line terminator(s)
    key: str | None = None
    value: str | None = None  # decoded value
    commented: bool = False  # "# KEY=value" (a slot, not active)
    lead: str = ""  # leading whitespace / "export "
    suffix: str = ""  # text after the value, e.g. "   # seconds"
    eol: str = "\n"


def _eol(raw: str) -> tuple[str, str]:
    for ending in ("\r\n", "\n", "\r"):
        if raw.endswith(ending):
            return raw[: -len(ending)], ending
    return raw, ""


def _unescape_dollars(text: str) -> str:
    return text.replace("$$", "$")


def parse_value(rest: str) -> tuple[str, str] | None:
    """Parse the part after "=". Returns (value, suffix) or None if a quote is not closed."""
    if rest.startswith("'"):
        end = rest.find("'", 1)
        if end < 0:
            return None
        return rest[1:end], rest[end + 1 :]
    if rest.startswith('"'):
        out, i = [], 1
        while i < len(rest):
            ch = rest[i]
            if ch == "\\" and i + 1 < len(rest):
                nxt = rest[i + 1]
                out.append(_DQ_ESCAPES.get(nxt, "\\" + nxt))
                i += 2
            elif ch == "$" and rest[i + 1 : i + 2] == "$":
                out.append("$")
                i += 2
            elif ch == '"':
                return "".join(out), rest[i + 1 :]
            else:
                out.append(ch)
                i += 1
        return None
    match = re.search(r" #", rest)
    value, suffix = (rest[: match.start()], rest[match.start() :]) if match else (rest, "")
    stripped = value.rstrip()
    suffix = value[len(stripped) :] + suffix
    return _unescape_dollars(stripped), suffix


def _escape_dollars(value: str) -> str:
    out, pos = [], 0
    for match in _REFERENCE.finditer(value):
        out.append(value[pos : match.start()].replace("$", "$$"))
        out.append(match.group(0))
        pos = match.end()
    out.append(value[pos:].replace("$", "$$"))
    return "".join(out)


def encode_value(value: str) -> str:
    """Write a value so that compose reads it back unchanged."""
    if value == "":
        return ""
    needs_quotes = (
        value != value.strip()
        or value[0] in "'\""
        or re.search(r"\s#", value)
        or "\n" in value
        or "\r" in value
    )
    if not needs_quotes:
        return _escape_dollars(value)
    if "'" not in value and "$" not in value and "\n" not in value and "\r" not in value:
        return f"'{value}'"
    body = value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\r", "\\r")
    return f'"{_escape_dollars(body)}"'


class EnvFile:
    def __init__(self, lines: list[EnvLine]):
        self.lines = lines

    # --- reading -----------------------------------------------------------

    @classmethod
    def parse(cls, text: str) -> "EnvFile":
        physical = re.findall(r"[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$", text)
        lines: list[EnvLine] = []
        i = 0
        while i < len(physical):
            raw = physical[i]
            i += 1
            body, eol = _eol(raw)
            for pattern, commented in ((_ACTIVE, False), (_COMMENTED, True)):
                match = pattern.match(body)
                if not match:
                    continue
                rest = match.group("rest")
                parsed = parse_value(rest)
                # A double-quoted value may continue on the next lines (active only).
                while parsed is None and not commented and rest.startswith('"') and i < len(physical):
                    nxt_body, eol = _eol(physical[i])
                    raw += physical[i]
                    rest += "\n" + nxt_body
                    body += "\n" + nxt_body
                    i += 1
                    parsed = parse_value(rest)
                if parsed is None:
                    if commented:
                        continue
                    parsed = (rest, "")  # unterminated quote: keep the raw text
                value, suffix = parsed
                lines.append(EnvLine(raw, match.group("key"), value, commented, match.group("lead"), suffix, eol))
                break
            else:
                lines.append(EnvLine(raw, eol=eol))
        return cls(lines)

    @classmethod
    def load(cls, path: Path) -> "EnvFile":
        with open(path, encoding="utf-8", newline="") as f:
            return cls.parse(f.read())

    def render(self) -> str:
        return "".join(line.raw for line in self.lines)

    def values(self) -> dict[str, str]:
        """Active values (the last assignment wins, as in compose)."""
        return {line.key: line.value for line in self.lines if line.key and not line.commented}

    def get(self, key: str) -> str | None:
        return self.values().get(key)

    def sections(self) -> list[tuple[int, str]]:
        """(line index, title) of "# --- Title ---" headings."""
        result = []
        for index, line in enumerate(self.lines):
            match = _SECTION.match(line.raw.strip()) if line.key is None else None
            if match and match.group("title"):
                result.append((index, match.group("title")))
        return result

    # --- writing -----------------------------------------------------------

    def _default_eol(self) -> str:
        for line in self.lines:
            if line.eol:
                return line.eol
        return "\n"

    @staticmethod
    def _assignment(key: str, value: str, lead: str = "", suffix: str = "") -> str:
        return f"{lead}{key}={encode_value(value)}{suffix}"

    def set(self, key: str, value: str, section: str | None = None) -> None:
        """Set key=value. section: the .env.example section title to file a new key under."""
        active = [line for line in self.lines if line.key == key and not line.commented]
        if active:
            line = active[-1]
            if line.value == value:
                return  # unchanged: keep the original text (and its quoting) as is
            self._rewrite(line, key, value, line.lead, line.suffix)
            return
        slots = [line for line in self.lines if line.key == key and line.commented]
        if slots:
            line = slots[0]
            self._rewrite(line, key, value, line.lead, line.suffix)
            line.commented = False
            return
        eol = self._default_eol()
        new = EnvLine("", key, None, eol=eol)
        self._rewrite(new, key, value)
        self.lines.insert(self._insert_position(section), new)

    def _rewrite(self, line: EnvLine, key: str, value: str, lead: str = "", suffix: str = "") -> None:
        line.raw = self._assignment(key, value, lead, suffix) + (line.eol or self._default_eol())
        line.eol = line.eol or self._default_eol()
        line.value, line.lead, line.suffix = value, lead, suffix

    def _insert_position(self, section: str | None) -> int:
        """Index for a new line: end of the named section, or of the managed section."""
        sections = self.sections()
        if self.lines and not self.lines[-1].eol:
            # Last line has no terminator: give it one before appending.
            last = self.lines[-1]
            last.eol = self._default_eol()
            last.raw += last.eol
        for title in (section, MANAGED_SECTION):
            if not title:
                continue
            for n, (index, found) in enumerate(sections):
                if found.lower() == title.lower():
                    end = sections[n + 1][0] if n + 1 < len(sections) else len(self.lines)
                    while end > index + 1 and not self.lines[end - 1].raw.strip():
                        end -= 1
                    return end
        # Create the managed section at the end.
        eol = self._default_eol()
        if self.lines and self.lines[-1].raw.strip():
            self.lines.append(EnvLine(eol, eol=eol))
        heading = f"# --- {MANAGED_SECTION} " + "-" * max(3, 76 - len(MANAGED_SECTION) - 7)
        self.lines.append(EnvLine(heading + eol, eol=eol))
        return len(self.lines)

    def unset(self, key: str) -> bool:
        """Comment out every active assignment of key. Returns True if anything changed."""
        changed = False
        for line in self.lines:
            if line.key == key and not line.commented:
                body, eol = _eol(line.raw)
                line.raw = "# " + body.lstrip() + eol
                line.commented = True
                line.lead = line.lead.lstrip()
                changed = True
        return changed

    def save(self, path: Path, backup: Path | None = None) -> None:
        """Write atomically (temp file + rename in the same directory), keeping the mode."""
        path = Path(path)
        try:
            mode = path.stat().st_mode & 0o7777
        except FileNotFoundError:
            mode = 0o600
        if backup is not None and path.exists():
            shutil.copy2(path, backup)
            os.chmod(backup, mode)
        fd, tmp = tempfile.mkstemp(prefix=".env.", dir=path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
                f.write(self.render())
            os.chmod(tmp, mode)
            os.replace(tmp, path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise
