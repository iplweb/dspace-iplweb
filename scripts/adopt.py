#!/usr/bin/env python3
"""Adopt a DSpace 7, 8 or 9 installed "the classic way" on this server.

Classic = Tomcat (or the runnable jar) with the backend in [dspace], the Angular
UI under node/pm2, a system Solr and a system PostgreSQL, all on one disk.

    adopt.py report   [--json FILE]     discovery, read-only: what is there, what
                                        happens to it, estimated time and space
    adopt.py propose  [--install]       .env + site/ proposal in adopt/proposal/
                                        (--install copies them into place)
    adopt.py migrate  [--yes] ...       stop the old services, dump, export the
                                        statistics, import into this stack, verify
    adopt.py verify                     compare old and new (counts, handles,
                                        files, statistics)

Common options: --root DIR (look at a copy of a server's file tree instead of /),
--dspace-dir DIR, --ui-dir DIR, --offline (no upstream config download).
See docs/adopt.md. Only the Python standard library is used (Python >= 3.6):
the old server needs nothing installed besides python3 and docker.

Nothing of the old installation is changed or deleted: it is read, its
services are stopped (migrate, after confirmation), and it can be started again.
"""

import argparse
import concurrent.futures
import csv
import datetime
import difflib
import glob
import hashlib
import json
import os
import re
import secrets
import shlex
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET_MAJOR = 10
SUPPORTED_MAJORS = (7, 8, 9)
UPSTREAM_RAW = "https://raw.githubusercontent.com/DSpace/DSpace/dspace-{version}/dspace/config/{path}"

COMMON_DSPACE_DIRS = [
    "/dspace",
    "/opt/dspace",
    "/srv/dspace",
    "/usr/local/dspace",
    "/var/dspace",
    "/data/dspace",
    "/home/dspace/dspace",
    "/home/dspace",
    "/opt/dspace/dspace",
]
COMMON_UI_DIRS = [
    "/dspace-angular",
    "/opt/dspace-angular",
    "/srv/dspace-angular",
    "/home/dspace/dspace-angular",
    "/var/www/dspace-angular",
    "/var/www/html/dspace-angular",
    "/dspace-ui",
    "/opt/dspace-ui",
    "/srv/dspace-ui",
    "/home/dspace/dspace-ui",
    "/dspace/dspace-angular",
    "/opt/dspace/dspace-angular",
]

# Keys the stack sets itself (docker-compose.yml) or that point into the old
# file system: never copied into .env.
WIRING_KEYS = {
    "dspace.dir",
    "dspace.server.url",
    "dspace.ui.url",
    "dspace.server.ssr.url",
    "db.url",
    "db.username",
    "db.password",
    "db.schema",
    "db.driver",
    "db.dialect",
    "db.maxconnections",
    "db.maxwait",
    "db.maxidle",
    "db.jndi",
    "solr.server",
    "solr-statistics.server",
    "solr.authority.server",
    "oai.solr.url",
    "discovery.search.server",
    "qaevents.solr.server",
    "suggestion.solr.server",
    "assetstore.dir",
    "log.dir",
    "log.report.dir",
    "upload.temp.dir",
    "handle.dir",
    "proxies.trusted.ipranges",
    "proxies.trusted.include_ui_ip",
    "dspace.hostname",
    "dspace.baseUrl",
    "dspace.url",
    "dspace.oai.url",
}
# Mapped to stack settings instead of a literal override.
MAPPED_KEYS = {"dspace.ui.url", "dspace.name", "default.locale", "webui.supported.locales"}
MAIL_KEYS = [
    "mail.server",
    "mail.server.port",
    "mail.server.username",
    "mail.server.password",
    "mail.extraproperties",
    "mail.from.address",
    "mail.admin",
    "feedback.recipient",
    "alert.recipient",
    "registration.notify",
    "mail.server.disabled",
    "mail.charset",
    "mail.allowed.referrers",
    "mail.helpdesk",
]
AUTH_MANUAL = {
    "LDAPAuthentication": "LDAP",
    "LDAPHierarchicalAuthentication": "LDAP (hierarchical)",
    "ShibAuthentication": "Shibboleth (needs a Shibboleth SP in front of the stack)",
    "OidcAuthentication": "OpenID Connect",
    "OrcidAuthentication": "ORCID",
    "X509Authentication": "X.509 client certificates",
    "IPAuthentication": "IP-based groups",
    "SamlAuthentication": "SAML",
}
# Files under [dspace]/config compared with the upstream defaults of the old version.
CONFIG_FILE_GLOBS = [
    "*.xml",
    "*.license",
    "emails/*",
    "controlled-vocabularies/*",
    "spring/api/*.xml",
    "spring/rest/*.xml",
    "spring/oai/*.xml",
    "crosswalks/*.xsl",
    "crosswalks/*.properties",
    "entities/*.xml",
]
IGNORED_SUFFIXES = (".old", ".new", ".bak", "~", ".orig", ".dpkg-old", ".dpkg-dist", ".rpmnew", ".rpmsave", ".swp")
# Customised files that are activated in site/dspace-config/ (all other customised
# files are proposed as *.example, i.e. inactive, for a review).
ACTIVE_CONFIG_FILES = re.compile(r"^(emails/.*|controlled-vocabularies/.*)$")
# Customised submission forms: proposed inactive (*.example) too, with a warning.
# DSpace 10 validates them at startup and the backend does not start with an
# invalid one, and forms written for 7/8/9 often are (removed input types,
# renamed steps, missing vocabularies).
REVIEW_CONFIG_FILES = re.compile(r"^(item-submission\.xml|submission-forms\.xml)$")
# Not copied from an old handle server directory: logs and transaction state.
HANDLE_DIR_IGNORE = ("logs", "error.log*", "access.log*", "txns", "delete_this_to_stop_server")
# Crontab commands and what the stack's Cronicle does about them (images/cron/jobs.json).
CRONICLE_DEFAULTS = {
    "filter-media": "default Cronicle task",
    "oai": "default Cronicle task (oai import)",
    "subscription-send": "default Cronicle tasks (D/W/M)",
    "sub-daily": "default Cronicle tasks (subscription-send; sub-daily is DSpace 6)",
    "cleanup": "default Cronicle task",
    "process-cleaner": "default Cronicle task",
    "checker": "default Cronicle task",
    "checker-emailer": "default Cronicle task (disabled until mail is set up)",
    "healthcheck": "default Cronicle task (disabled until mail is set up)",
    "index-discovery": "Cronicle task, run by hand (index-discovery -b)",
}


# --------------------------------------------------------------------------- utils


class AdoptError(Exception):
    """A condition that stops the command with a message (exit code 2)."""


def eprint(*args):
    print(*args, file=sys.stderr)


def run(cmd, env=None, check=True, capture=True, input_text=None, cwd=None):
    """Run a command (a list, never a shell string); return CompletedProcess."""
    full_env = None
    if env:
        full_env = dict(os.environ)
        full_env.update(env)
    proc = subprocess.run(
        cmd,
        env=full_env,
        cwd=cwd,
        input=input_text,
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.PIPE if capture else None,
        universal_newlines=True,
    )
    if check and proc.returncode != 0:
        raise AdoptError(
            "command failed ({}): {}\n{}".format(
                proc.returncode, " ".join(shlex.quote(c) for c in cmd), (proc.stderr or "").strip()[-2000:]
            )
        )
    return proc


def read_text(path, limit=None):
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            return fh.read(limit) if limit else fh.read()
    except FileNotFoundError:
        return None
    except PermissionError:
        NOTES.append("permission denied: {} (run as root to read it)".format(path))
        return None
    except IsADirectoryError:
        return None


NOTES = []  # unreadable paths etc., reported at the end


def human_size(n):
    if n is None:
        return "?"
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if abs(n) < 1024 or unit == "TB":
            return "{:.0f} {}".format(n, unit) if unit == "B" else "{:.1f} {}".format(n, unit)
        n /= 1024.0
    return str(n)


def human_time(seconds):
    seconds = int(seconds)
    if seconds < 90:
        return "{} s".format(max(seconds, 1))
    if seconds < 5400:
        return "{} min".format(round(seconds / 60))
    return "{:.1f} h".format(seconds / 3600.0)


def dir_size(path):
    """Bytes and file count under path (du -sb when available, else a walk)."""
    if shutil.which("du"):
        proc = run(["du", "-sb", path], check=False)
        if proc.returncode == 0 and proc.stdout.strip():
            size = int(proc.stdout.split()[0])
            count = None
            if shutil.which("find"):
                cproc = run(["find", path, "-type", "f", "-printf", "."], check=False)
                count = len(cproc.stdout) if cproc.returncode == 0 else None
            return size, count
    total, count = 0, 0
    for base, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.lstat(os.path.join(base, name)).st_size
                count += 1
            except FileNotFoundError:
                continue  # removed while walking
    return total, count


def http_get(url, timeout=15, binary=False):
    req = urllib.request.Request(url, headers={"User-Agent": "dspace-iplweb-adopt"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = resp.read()
    return data if binary else data.decode("utf-8", errors="replace")


def http_json(url, timeout=15):
    return json.loads(http_get(url, timeout=timeout))


def confirm(question, assume_yes):
    if assume_yes:
        print(question + " [yes]")
        return True
    try:
        answer = input(question + " Type 'yes' to continue: ")
    except EOFError:
        return False
    return answer.strip().lower() == "yes"


# ------------------------------------------------------------- DSpace .cfg files


def parse_properties(text):
    """Apache Commons Configuration .properties subset: list of (key, raw value)."""
    out = []
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i].strip()
        i += 1
        if not line or line[0] in "#!":
            continue
        while line.endswith("\\") and not line.endswith("\\\\") and i < len(lines):
            line = line[:-1] + lines[i].strip()
            i += 1
        m = re.match(r"^([^=:\s]+)\s*[=:]\s*(.*)$", line) or re.match(r"^(\S+)\s+(.*)$", line)
        if m:
            out.append((m.group(1), m.group(2).strip()))
    return out


class DSpaceConfig:
    """Effective configuration: local.cfg over dspace.cfg (+ its includes)."""

    def __init__(self, config_dir):
        self.config_dir = config_dir
        self.values = {}  # key -> list of raw values
        self.origin = {}  # key -> file it came from (relative to config_dir)
        self.files = []  # files read (relative)
        self.file_values = {}  # relative file -> {key: [values]}
        base = {}
        self._load("dspace.cfg", base)
        local = {}
        if os.path.exists(os.path.join(config_dir, "local.cfg")):
            self._load("local.cfg", local)
        self.values.update(base)
        self.values.update(local)

    def _load(self, rel, into):
        path = os.path.join(self.config_dir, rel)
        text = read_text(path)
        if text is None:
            return
        self.files.append(rel)
        per_file = self.file_values.setdefault(rel, {})
        for key, value in parse_properties(text):
            if key == "include":
                inc = self.resolve(value, extra=into)
                inc_rel = os.path.relpath(inc, self.config_dir) if os.path.isabs(inc) else inc
                if inc_rel.startswith("${"):
                    continue
                if inc_rel not in self.files:
                    self._load(inc_rel, into)
                continue
            per_file.setdefault(key, []).append(value)
            if key in into and self.origin.get(key) == rel:
                into[key].append(value)
            else:
                into[key] = [value]
                self.origin[key] = rel

    def raw(self, key):
        vals = self.values.get(key)
        return None if vals is None else vals[-1] if len(vals) == 1 else ", ".join(vals)

    def resolve(self, value, extra=None, depth=0):
        if value is None or depth > 10:
            return value

        def repl(m):
            name = m.group(1)
            if name == "module_dir":
                return "modules"
            vals = (extra or {}).get(name) or self.values.get(name)
            if not vals:
                env = os.environ.get(name)
                return env if env is not None else m.group(0)
            return self.resolve(vals[-1], extra, depth + 1)

        return re.sub(r"\$\{([^}]+)\}", repl, value)

    def get(self, key, default=None):
        vals = self.values.get(key)
        if not vals:
            return default
        return self.resolve(vals[-1])

    def get_list(self, key):
        vals = self.values.get(key) or []
        out = []
        for v in vals:
            out.extend(x.strip() for x in re.split(r"(?<!\\),", self.resolve(v)) if x.strip())
        return out


# ----------------------------------------------------------------- YAML (subset)


def _yaml_scalar(text):
    text = text.strip()
    if not text:
        return None
    if text[0] in "'\"" and text[-1] == text[0] and len(text) >= 2:
        return text[1:-1]
    if text.startswith("[") and text.endswith("]"):
        return [_yaml_scalar(x) for x in text[1:-1].split(",") if x.strip()]
    low = text.lower()
    if low in ("true", "yes"):
        return True
    if low in ("false", "no"):
        return False
    if low in ("null", "~"):
        return None
    if re.match(r"^-?\d+$", text):
        return int(text)
    return text


def _strip_comment(line):
    out, quote = [], None
    for i, ch in enumerate(line):
        if quote:
            if ch == quote:
                quote = None
        elif ch in "'\"":
            quote = ch
        elif ch == "#" and (i == 0 or line[i - 1] in " \t"):
            break
        out.append(ch)
    return "".join(out).rstrip()


def parse_yaml(text):
    """Block-style YAML subset (maps, lists, scalars): enough for config.*.yml."""
    lines = []
    for raw in text.splitlines():
        line = _strip_comment(raw.replace("\t", "  "))
        if line.strip() and not line.strip().startswith("---"):
            lines.append((len(line) - len(line.lstrip()), line.strip()))
    pos = [0]

    def block(indent):
        if pos[0] >= len(lines):
            return None
        ind, content = lines[pos[0]]
        if content.startswith("- ") or content == "-":
            items = []
            while pos[0] < len(lines) and lines[pos[0]][0] == ind and lines[pos[0]][1].startswith("-"):
                content = lines[pos[0]][1][1:].strip()
                if not content:
                    pos[0] += 1
                    items.append(block(lines[pos[0]][0]) if pos[0] < len(lines) and lines[pos[0]][0] > ind else None)
                    continue
                if re.match(r"^[^'\"\[{][^:]*:(\s|$)", content):
                    # "- key: value" starts a map whose other keys are indented further
                    item_indent = ind + 2
                    lines[pos[0]] = (item_indent, content)
                    items.append(mapping(item_indent))
                else:
                    pos[0] += 1
                    items.append(_yaml_scalar(content))
            return items
        return mapping(ind)

    def mapping(indent):
        out = {}
        while pos[0] < len(lines):
            ind, content = lines[pos[0]]
            if ind < indent or content.startswith("- ") and ind == indent and out:
                break
            if ind > indent:
                pos[0] += 1  # unexpected indentation: skip
                continue
            m = re.match(r"^([^:]+?):(?:\s+(.*))?$", content)
            if not m:
                pos[0] += 1
                continue
            key, value = m.group(1).strip().strip("'\""), m.group(2)
            pos[0] += 1
            if value is None or value == "":
                if pos[0] < len(lines) and (
                    lines[pos[0]][0] > ind or (lines[pos[0]][0] == ind and lines[pos[0]][1].startswith("-"))
                ):
                    out[key] = block(lines[pos[0]][0])
                else:
                    out[key] = None
            elif value in ("|", ">", "|-", ">-"):
                parts = []
                while pos[0] < len(lines) and lines[pos[0]][0] > ind:
                    parts.append(lines[pos[0]][1])
                    pos[0] += 1
                out[key] = "\n".join(parts)
            else:
                out[key] = _yaml_scalar(value)
        return out

    return block(lines[0][0]) if lines else {}


# --------------------------------------------------------------- old PostgreSQL


def parse_jdbc(url):
    m = re.match(r"^jdbc:postgresql://([^/:?]+)(?::(\d+))?/([^?]+)", url or "")
    if not m:
        return None
    return {"host": m.group(1), "port": int(m.group(2) or 5432), "name": m.group(3)}


class OldDatabase:
    """psql/pg_dump against the old database; the password only in PGPASSWORD."""

    def __init__(self, host, port, name, user, password, client_image="postgres:17"):
        self.host, self.port, self.name, self.user = host, port, name, user
        self.password = password or ""
        self.client_image = client_image
        self.server_major = None

    def _cmd(self, tool):
        local = shutil.which(tool)
        if local and os.environ.get("ADOPT_PG_CLIENT") != "docker":
            if tool == "pg_dump" and self.server_major:
                out = run([local, "--version"], check=False).stdout
                m = re.search(r"(\d+)", out or "")
                if m and int(m.group(1)) < self.server_major:
                    return self._docker(tool)
            return [local]
        return self._docker(tool)

    def _docker(self, tool):
        if not shutil.which("docker"):
            raise AdoptError("neither {} nor docker is available".format(tool))
        # -e PGPASSWORD without a value: docker copies it from our environment.
        return ["docker", "run", "--rm", "-i", "--network", "host", "-e", "PGPASSWORD", self.client_image, tool]

    def conn_args(self):
        return ["-h", self.host, "-p", str(self.port), "-U", self.user, "-d", self.name]

    def query(self, sql):
        cmd = self._cmd("psql") + self.conn_args() + ["-X", "-At", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-c", sql]
        proc = run(cmd, env={"PGPASSWORD": self.password, "PGCONNECT_TIMEOUT": "10"})
        return [line.split("\t") for line in proc.stdout.splitlines() if line != ""]

    def scalar(self, sql):
        rows = self.query(sql)
        return rows[0][0] if rows and rows[0] else None

    def dump(self, out_path):
        cmd = self._cmd("pg_dump") + self.conn_args() + ["-Fc", "--no-owner", "--no-acl"]
        with open(out_path, "wb") as fh:
            proc = subprocess.run(
                cmd, stdout=fh, stderr=subprocess.PIPE, env=dict(os.environ, PGPASSWORD=self.password)
            )
        if proc.returncode != 0:
            raise AdoptError("pg_dump failed: " + proc.stderr.decode("utf-8", "replace")[-2000:])


COUNT_QUERIES = {
    "items_archived": "SELECT count(*) FROM item WHERE in_archive AND NOT withdrawn",
    "items_withdrawn": "SELECT count(*) FROM item WHERE withdrawn",
    "items_all": "SELECT count(*) FROM item",
    "communities": "SELECT count(*) FROM community",
    "collections": "SELECT count(*) FROM collection",
    "bitstreams": "SELECT count(*) FROM bitstream WHERE NOT deleted",
    "bitstreams_bytes": "SELECT coalesce(sum(size_bytes),0) FROM bitstream WHERE NOT deleted",
    "handles": "SELECT count(*) FROM handle",
    "epersons": "SELECT count(*) FROM eperson",
    "groups": "SELECT count(*) FROM epersongroup",
    "workspace_items": "SELECT count(*) FROM workspaceitem",
}


def db_counts(query_fn):
    out = {}
    for key, sql in COUNT_QUERIES.items():
        try:
            out[key] = int(query_fn(sql))
        except (AdoptError, TypeError, ValueError) as exc:
            out[key] = None
            NOTES.append("count {} failed: {}".format(key, str(exc).splitlines()[0]))
    return out


def asset_path(internal_id):
    """Path of a bitstream file under the assetstore (DSBitStoreService: 3 levels of 2 characters)."""
    return "{}/{}/{}/{}".format(internal_id[0:2], internal_id[2:4], internal_id[4:6], internal_id)


def parse_handle_config(text):
    """What the stack needs from a handle server's config.dct: ports, bind address, storage.

    {"tcp_port": "2641", "http_port": "8000", "bind_address": "192.0.2.10",
     "storage_class": "org.dspace.handle.HandlePlugin"}; missing entries are None.
    """
    result = {"tcp_port": None, "http_port": None, "bind_address": None, "storage_class": None}
    section = None
    for line in text.splitlines():
        m = re.match(r'\s*"(\w+)"\s*=\s*(?:"([^"]*)"|\{)', line)
        if not m:
            if re.match(r"\s*}", line):
                section = None
            continue
        key, value = m.group(1), m.group(2)
        if value is None:
            section = key
        elif key == "bind_port" and section == "hdl_tcp_config":
            result["tcp_port"] = value
        elif key == "bind_port" and section == "hdl_http_config":
            result["http_port"] = value
        elif key == "bind_address" and result["bind_address"] is None:
            result["bind_address"] = value
        elif key == "storage_class":
            result["storage_class"] = value
    return result


def site_config_destination(rel):
    """Where a customised config file of the old installation goes in site/, and a note.

    Returns (path relative to site/, active, note).
    """
    if rel == "default.license":
        return os.path.join("license", "default.license"), True, "replaces the stack's Polish default licence"
    if ACTIVE_CONFIG_FILES.match(rel):
        return os.path.join("dspace-config", rel), True, "active; check it against DSpace {}".format(TARGET_MAJOR)
    if REVIEW_CONFIG_FILES.match(rel):
        return (
            os.path.join("dspace-config", rel + ".example"),
            False,
            "INACTIVE (.example): review before enabling, DSpace {} refuses invalid forms and the backend "
            "then does not start; enable by renaming it to {}".format(TARGET_MAJOR, os.path.basename(rel)),
        )
    return os.path.join("dspace-config", rel + ".example"), False, "inactive (.example): review, then rename"


def handle_server_wanted(handle):
    """Whether the stack runs a handle server for the old one: it was running, or it is set up
    (config.dct with the DSpace plugin) for a real prefix. A server that is down when the report
    is made (crashed, or stopped by an update and never started again) is not a reason to stop
    resolving the prefix."""
    if not handle.get("server_dir"):
        return False
    if handle.get("running"):
        return True
    conf = handle.get("config") or {}
    return conf.get("storage_class") == "org.dspace.handle.HandlePlugin" and handle.get("prefix") not in (
        None,
        "",
        "123456789",
    )


def handle_settings(handle):
    """.env settings for the stack's handle server taken over from the old one: [(key, value, comment)]."""
    if not handle.get("server_dir"):
        return []
    conf = handle.get("config") or {}
    if handle.get("running"):
        why = "the old one was running"
    elif handle_server_wanted(handle):
        why = "the old one was set up for prefix {} but NOT running: check it was not down by accident".format(
            handle.get("prefix")
        )
    else:
        why = "the old one was not running"
    result = [("HANDLE_SERVER_ENABLED", "1" if handle_server_wanted(handle) else "0", "Handle server: " + why)]
    if conf.get("tcp_port") and conf["tcp_port"] != "2641":
        result.append(("HANDLE_PORT", conf["tcp_port"], "Port of the old handle server (in its site record)"))
    if conf.get("http_port") and conf["http_port"] != "8000":
        result.append(("HANDLE_HTTP_PORT", conf["http_port"], "HTTP port of the old handle server"))
    return result


def md5_file(path):
    digest = hashlib.md5()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


# --------------------------------------------------------------------- discovery


class Finding:
    FOUND, AUTO, DECISION, UNSUPPORTED = "found", "auto", "decision", "unsupported"


class Discovery:
    def __init__(self, args):
        self.args = args
        self.root = os.path.abspath(args.root or os.environ.get("ADOPT_ROOT") or "/")
        proc_default = "/proc" if self.root == "/" else os.path.join(self.root, "proc")
        self.proc_dir = args.proc or proc_default
        self.d = {"generated": datetime.datetime.now().isoformat(timespec="seconds"), "root": self.root, "findings": []}
        self.cfg = None

    # path helpers: "server paths" are as the old installation sees them,
    # "host paths" are where this script reads them (root + server path).
    def hp(self, server_path):
        if self.root == "/":
            return server_path
        return os.path.join(self.root, server_path.lstrip("/"))

    def sp(self, host_path):
        if self.root == "/":
            return host_path
        rel = os.path.relpath(host_path, self.root)
        return "/" + rel if not rel.startswith("..") else host_path

    def add(self, category, area, message, **extra):
        item = {"category": category, "area": area, "message": message}
        item.update(extra)
        self.d["findings"].append(item)

    # ---- processes, services
    def scan_processes(self):
        procs = []
        for path in glob.glob(os.path.join(self.proc_dir, "[0-9]*", "cmdline")):
            try:
                with open(path, "rb") as fh:
                    argv = [a.decode("utf-8", "replace") for a in fh.read().split(b"\0") if a]
            except (FileNotFoundError, PermissionError, ProcessLookupError):
                continue
            if not argv:
                continue
            pid_dir = os.path.dirname(path)
            uid = None
            status = read_text(os.path.join(pid_dir, "status")) or ""
            m = re.search(r"^Uid:\s+(\d+)", status, re.M)
            if m:
                uid = int(m.group(1))
            try:
                cwd = os.readlink(os.path.join(pid_dir, "cwd"))
            except (FileNotFoundError, PermissionError, OSError):
                cwd = None
            procs.append({"pid": int(os.path.basename(pid_dir)), "argv": argv, "uid": uid, "cwd": cwd})
        return procs

    def classify_processes(self, procs):
        found = {
            "tomcat": [],
            "dspace_jar": [],
            "solr": [],
            "node_ui": [],
            "pm2": [],
            "handle_server": [],
            "postgres": [],
            "webserver": [],
        }
        for p in procs:
            line = " ".join(p["argv"])
            exe = os.path.basename(p["argv"][0])
            entry = {"pid": p["pid"], "uid": p["uid"], "cmdline": line[:4000], "cwd": p["cwd"]}
            if "org.apache.catalina.startup.Bootstrap" in line:
                found["tomcat"].append(entry)
            elif "server-boot.jar" in line or "org.dspace.app.ServerBootApplication" in line:
                found["dspace_jar"].append(entry)
            elif "solr" in line and ("start.jar" in line or "-Dsolr.solr.home" in line or "solr.install.dir" in line):
                found["solr"].append(entry)
            elif "net.handle.server.Main" in line:
                found["handle_server"].append(entry)
            elif "PM2" in line and "God Daemon" in line:
                found["pm2"].append(entry)
            elif exe.startswith("node") and ("dist/server/main.js" in line or "server/main" in line):
                found["node_ui"].append(entry)
            elif exe in ("postgres", "postmaster") and len(p["argv"]) > 1 and "-D" in p["argv"]:
                found["postgres"].append(entry)
            elif exe in ("nginx", "apache2", "httpd") or line.startswith("nginx: master"):
                found["webserver"].append(entry)
        return found

    def scan_systemd(self):
        units = []
        dirs = ["/etc/systemd/system", "/lib/systemd/system", "/usr/lib/systemd/system"]
        seen = set()
        for d in dirs:
            for path in sorted(glob.glob(self.hp(d) + "/*.service") + glob.glob(self.hp(d) + "/*/*.service")):
                name = os.path.basename(path)
                if name in seen or not re.search(r"tomcat|dspace|solr|pm2|handle|angular", name, re.I):
                    continue
                seen.add(name)
                text = read_text(path) or ""
                units.append(
                    {
                        "unit": name,
                        "path": self.sp(path),
                        "user": (re.findall(r"^User=(.*)$", text, re.M) or [None])[-1],
                        "exec": re.findall(r"^ExecStart=(.*)$", text, re.M),
                        "environment": re.findall(r"^Environment(?:File)?=(.*)$", text, re.M),
                    }
                )
        return units

    # ---- DSpace dir
    def find_dspace_dir(self, processes, units):
        candidates = []  # (server path, why)
        explicit = self.args.dspace_dir or os.environ.get("ADOPT_DSPACE_DIR")
        if explicit:
            candidates.append((explicit, "--dspace-dir"))
        catalina_bases = []
        for kind in ("tomcat", "dspace_jar"):
            for p in processes[kind]:
                for m in re.finditer(r"-?-Ddspace\.dir=(\S+)|--dspace\.dir=(\S+)", p["cmdline"]):
                    candidates.append((m.group(1) or m.group(2), "running process {}".format(p["pid"])))
                for m in re.finditer(r"-Dcatalina\.base=(\S+)", p["cmdline"]):
                    catalina_bases.append(m.group(1))
                m = re.search(r"(\S+)/webapps/server-boot\.jar", p["cmdline"])
                if m and m.group(1).startswith("/"):
                    candidates.append((m.group(1), "runnable jar of process {}".format(p["pid"])))
        for u in units:
            blob = " ".join(u["exec"] + u["environment"])
            for m in re.finditer(r"dspace\.dir=([^\s\"']+)", blob):
                candidates.append((m.group(1), "systemd unit " + u["unit"]))
            for m in re.finditer(r"CATALINA_BASE=([^\s\"']+)", blob):
                catalina_bases.append(m.group(1))
            m = re.search(r"(\S+)/webapps/server-boot\.jar", blob)
            if m:
                candidates.append((m.group(1), "systemd unit " + u["unit"]))
        catalina_bases += [
            "/var/lib/tomcat9",
            "/var/lib/tomcat10",
            "/var/lib/tomcat",
            "/usr/share/tomcat",
            "/opt/tomcat",
            "/usr/local/tomcat",
            "/opt/tomcat9",
            "/etc/tomcat9",
            "/etc/tomcat",
        ]
        catalina_bases += [self.sp(p) for p in glob.glob(self.hp("/opt") + "/*tomcat*")]
        for d in glob.glob(self.hp("/etc/default") + "/tomcat*"):
            for m in re.finditer(r"dspace\.dir=([^\s\"']+)", read_text(d) or ""):
                candidates.append((m.group(1), self.sp(d)))
        webapps = []
        for base in dict.fromkeys(catalina_bases):
            for f in ("conf/catalina.properties", "bin/setenv.sh", "catalina.properties"):
                for m in re.finditer(r"dspace\.dir\s*=\s*([^\s\"']+)", read_text(self.hp(os.path.join(base, f))) or ""):
                    candidates.append((m.group(1), os.path.join(base, f)))
            for ctx in glob.glob(self.hp(base) + "/conf/Catalina/localhost/*.xml") + glob.glob(
                self.hp("/etc/tomcat*") + "/Catalina/localhost/*.xml"
            ):
                m = re.search(r'docBase="([^"]+)"', read_text(ctx) or "")
                if m:
                    webapps.append((m.group(1), self.sp(ctx)))
            for w in glob.glob(self.hp(base) + "/webapps/*"):
                if os.path.islink(w):  # e.g. webapps/server -> [dspace]/webapps/server, as the server sees it
                    target = os.readlink(w)
                    webapp = (
                        target
                        if target.startswith("/")
                        else os.path.normpath(os.path.join(self.sp(os.path.dirname(w)), target))
                    )
                else:
                    webapp = self.sp(w)
                if os.path.isdir(self.hp(os.path.join(webapp, "WEB-INF"))):
                    webapps.append((webapp, self.sp(w)))
        found_webapps = []
        for webapp, why in webapps:
            props = read_text(self.hp(os.path.join(webapp, "WEB-INF/classes/application.properties"))) or ""
            m = re.search(r"^dspace\.dir\s*=\s*(\S+)", props, re.M)
            if m and not m.group(1).startswith("${"):
                candidates.append((m.group(1), "webapp " + webapp))
            if os.path.isdir(self.hp(os.path.join(webapp, "WEB-INF"))):
                found_webapps.append(webapp)
            m = re.match(r"^(.*)/webapps/[^/]+/?$", webapp)
            if m:
                candidates.append((m.group(1), "Tomcat context " + why))
        for path in COMMON_DSPACE_DIRS:
            candidates.append((path, "common location"))
        valid, seen = [], set()
        for path, why in candidates:
            norm = os.path.normpath(path)
            if norm in seen:
                continue
            seen.add(norm)
            if os.path.isfile(self.hp(os.path.join(norm, "config/dspace.cfg"))):
                valid.append({"path": norm, "why": why})
        self.d["tomcat_webapps"] = found_webapps
        return valid

    # ---- version
    def detect_version(self, dspace_dir, webapps):
        versions = []
        jar_re = re.compile(r"dspace-api-(\d+)\.(\d+)(?:\.(\d+))?(?:-SNAPSHOT)?\.jar$")
        search = [os.path.join(dspace_dir, "lib"), os.path.join(dspace_dir, "webapps/server/WEB-INF/lib")]
        search += [os.path.join(w, "WEB-INF/lib") for w in webapps]
        for d in search:
            for jar in glob.glob(self.hp(d) + "/dspace-api-*.jar"):
                m = jar_re.search(os.path.basename(jar))
                if m:
                    versions.append((tuple(int(x) for x in m.groups() if x is not None), self.sp(jar)))
        boot = self.hp(os.path.join(dspace_dir, "webapps/server-boot.jar"))
        if os.path.isfile(boot):
            try:
                with zipfile.ZipFile(boot) as zf:
                    for name in zf.namelist():
                        m = jar_re.search(name)
                        if m:
                            versions.append(
                                (tuple(int(x) for x in m.groups() if x is not None), self.sp(boot) + "!" + name)
                            )
            except (zipfile.BadZipFile, OSError) as exc:
                NOTES.append("cannot read {}: {}".format(boot, exc))
        legacy_ui = [w for w in ("xmlui", "jspui") if os.path.isdir(self.hp(os.path.join(dspace_dir, "webapps", w)))]
        dspace_cfg = read_text(self.hp(os.path.join(dspace_dir, "config/dspace.cfg"))) or ""
        markers = {
            "legacy_ui_webapps": legacy_ui,
            "dspace.baseUrl_in_dspace.cfg": bool(re.search(r"^\s*dspace\.baseUrl\s*=", dspace_cfg, re.M)),
            "dspace.server.url_in_dspace.cfg": bool(re.search(r"^\s*dspace\.server\.url\s*=", dspace_cfg, re.M)),
        }
        version = None
        if versions:
            version = sorted(versions)[-1][0]
        return version, versions, markers

    # ---- the whole discovery
    def run(self):
        d = self.d
        procs = self.scan_processes() if os.path.isdir(self.proc_dir) else []
        processes = self.classify_processes(procs)
        units = self.scan_systemd()
        d["processes"] = processes
        d["systemd_units"] = units

        dirs = self.find_dspace_dir(processes, units)
        d["dspace_dir_candidates"] = dirs
        if not dirs:
            raise AdoptError(
                "No DSpace installation found (looked for config/dspace.cfg under "
                "running Tomcat/jar processes, systemd units, Tomcat contexts and "
                "{}). Give it with --dspace-dir.".format(", ".join(COMMON_DSPACE_DIRS))
            )
        dspace_dir = dirs[0]["path"]
        d["dspace_dir"] = dspace_dir
        if len(dirs) > 1:
            self.add(
                Finding.DECISION,
                "dspace",
                "Several DSpace directories found, using {} ({}); others: {}. Use --dspace-dir to pick another.".format(
                    dspace_dir, dirs[0]["why"], ", ".join(x["path"] for x in dirs[1:])
                ),
            )
        self.add(Finding.FOUND, "dspace", "DSpace directory {} ({})".format(dspace_dir, dirs[0]["why"]))

        version, jars, markers = self.detect_version(dspace_dir, d["tomcat_webapps"])
        d["version_jars"] = [{"version": ".".join(map(str, v)), "path": p} for v, p in jars]
        d["version_markers"] = markers
        self.cfg = DSpaceConfig(self.hp(os.path.join(dspace_dir, "config")))
        cfg = self.cfg
        d["config_files_read"] = cfg.files

        # database (needed for the version check too)
        self.discover_database(cfg)
        db_major = None
        sv = d["database"].get("schema_version_max")
        if sv:
            db_major = int(sv.split(".")[0])
        major = version[0] if version else None
        if major is None and (
            markers["legacy_ui_webapps"]
            or (markers["dspace.baseUrl_in_dspace.cfg"] and not markers["dspace.server.url_in_dspace.cfg"])
        ):
            major = 6
        if major is None and db_major:
            major = db_major
            self.add(
                Finding.DECISION,
                "dspace",
                "Version taken from the database schema only (no dspace-api jar found); check it.",
            )
        d["version"] = ".".join(map(str, version)) if version else (str(major) if major else None)
        d["major"] = major
        if major is None:
            raise AdoptError(
                "Cannot tell the DSpace version of {} (no dspace-api-*.jar, no schema_version). "
                "Check that it is a DSpace installation.".format(dspace_dir)
            )
        if major < 7 or markers["legacy_ui_webapps"]:
            raise AdoptError(
                "DSpace {} found in {} (XMLUI/JSPUI era). Only DSpace 7, 8 and 9 can be adopted: "
                "DSpace 5/6 need the official upgrade to 7 first (database migration and an export of the "
                "statistics with the old version), see https://wiki.lyrasis.org/display/DSDOC7x/Upgrading+DSpace.".format(
                    d["version"], dspace_dir
                )
            )
        if major >= TARGET_MAJOR:
            raise AdoptError(
                "DSpace {} found: nothing to upgrade. To move it into this stack use "
                "make import (scripts/import.sh).".format(d["version"])
            )
        self.add(
            Finding.FOUND,
            "dspace",
            "DSpace {} (jar: {}), database schema {}".format(
                d["version"], jars and sorted(jars)[-1][1] or "-", sv or "?"
            ),
        )
        if db_major and db_major > major + 1:
            self.add(
                Finding.DECISION,
                "database",
                "Database schema ({}) is newer than the code ({}).".format(sv, d["version"]),
            )

        self.discover_site(cfg)
        self.discover_assetstore(cfg)
        self.discover_solr(cfg)
        self.discover_handle(cfg, processes)
        self.discover_auth(cfg)
        self.discover_mail(cfg)
        self.discover_ui(processes)
        self.discover_cron()
        self.discover_proxy()
        self.discover_services(processes, units)
        self.discover_space()
        self.discover_config_diff()
        self.estimate()
        d["notes"] = NOTES
        return d

    def discover_config_diff(self):
        diff = ConfigDiff(self, self.args.offline, os.path.join(REPO, "adopt", "upstream"))
        keys = diff.changed_keys()
        files = diff.changed_files()
        self.config_diff = diff
        self.d["config_diff"] = {
            "upstream_version": diff.version,
            "upstream_compared": diff.upstream_ok,
            "keys": keys,
            "files": [{"path": r, "status": st} for r, st in files],
        }
        settable = [k for k in keys if k not in WIRING_KEYS and k not in MAPPED_KEYS]
        self.add(
            Finding.AUTO,
            "config",
            "{} settings differ from upstream DSpace {}{} -> dspace__P__ overrides "
            "in .env (make adopt-propose shows which need a decision).".format(
                len(settable), diff.version, "" if diff.upstream_ok else " (only local.cfg: upstream not compared)"
            ),
        )
        if files:
            self.add(
                Finding.DECISION,
                "config",
                "Customised files in {}/config: {}. make adopt-propose puts them "
                "into site/ (e-mails and vocabularies active, others as .example) with diffs; check them against "
                "DSpace {}. Submission forms stay inactive (.example): DSpace {} refuses invalid forms and "
                "the backend then does not start: review them before enabling (docs/adopt.md).".format(
                    self.d["dspace_dir"],
                    ", ".join("{} ({})".format(r, st) for r, st in files),
                    TARGET_MAJOR,
                    TARGET_MAJOR,
                ),
            )

    def discover_site(self, cfg):
        ui_url = cfg.get("dspace.ui.url")
        server_url = cfg.get("dspace.server.url")
        self.d["site"] = {
            "name": cfg.get("dspace.name"),
            "ui_url": ui_url,
            "server_url": server_url,
            "default_locale": cfg.get("default.locale"),
            "supported_locales": cfg.get_list("webui.supported.locales"),
        }
        self.add(
            Finding.AUTO,
            "site",
            "Name '{}', public URL {} (REST {}) -> DSPACE_PUBLIC_URL".format(
                cfg.get("dspace.name"), ui_url, server_url
            ),
        )
        if ui_url and server_url and not server_url.startswith(ui_url.rstrip("/") + "/"):
            self.add(
                Finding.DECISION,
                "site",
                "The REST API ({}) is not under the UI address ({}); the stack "
                "serves it at DSPACE_PUBLIC_URL/server. Clients with the old REST URL need a redirect.".format(
                    server_url, ui_url
                ),
            )

    def discover_database(self, cfg):
        url = cfg.get("db.url")
        info = {"url": url, "username": cfg.get("db.username") or "dspace", "schema": cfg.get("db.schema") or "public"}
        self.d["database"] = info
        conn = parse_jdbc(url)
        if not conn:
            self.add(Finding.UNSUPPORTED, "database", "db.url is not a PostgreSQL JDBC URL: {}".format(url))
            return
        info.update(conn)
        db = OldDatabase(
            conn["host"], conn["port"], conn["name"], cfg.get("db.username") or "dspace", cfg.get("db.password")
        )
        self.old_db = db
        try:
            info["server_version"] = db.scalar("SHOW server_version")
            db.server_major = int(re.match(r"(\d+)", info["server_version"]).group(1))
            info["size_bytes"] = int(db.scalar("SELECT pg_database_size(current_database())"))
            info["schema_version_max"] = db.scalar(
                "SELECT version FROM schema_version WHERE success ORDER BY installed_rank DESC LIMIT 1"
            )
            versions = [
                r[0] for r in db.query("SELECT version FROM schema_version WHERE success AND version IS NOT NULL")
            ]
            versions.sort(key=lambda v: [int(x) if x.isdigit() else 0 for x in re.split(r"[._]", v)])
            info["schema_version_max"] = versions[-1] if versions else info["schema_version_max"]
            info["counts"] = db_counts(db.scalar)
            stores = db.query("SELECT store_number, count(*) FROM bitstream WHERE NOT deleted GROUP BY 1 ORDER BY 1")
            info["bitstream_stores"] = {r[0]: int(r[1]) for r in stores}
            info["extensions"] = [r[0] for r in db.query("SELECT extname FROM pg_extension")]
            info["reachable"] = True
        except AdoptError as exc:
            info["reachable"] = False
            info["error"] = str(exc).strip().splitlines()[-1].strip()[:300]
            self.add(
                Finding.DECISION,
                "database",
                "Cannot connect to the old database {}:{}/{} as {}: {}. "
                "Start PostgreSQL (or fix the access) and run the report again.".format(
                    conn["host"], conn["port"], conn["name"], info["username"], info["error"]
                ),
            )
            return
        c = info["counts"]
        self.add(
            Finding.FOUND,
            "database",
            "PostgreSQL {} at {}:{}/{}, {} ({} items, {} withdrawn, {} communities, "
            "{} collections, {} files, {} handles, {} users)".format(
                info["server_version"],
                conn["host"],
                conn["port"],
                conn["name"],
                human_size(info["size_bytes"]),
                c["items_archived"],
                c["items_withdrawn"],
                c["communities"],
                c["collections"],
                c["bitstreams"],
                c["handles"],
                c["epersons"],
            ),
        )
        self.add(
            Finding.AUTO,
            "database",
            "pg_dump -Fc of the old database, restored into the stack's PostgreSQL 17; "
            "DSpace migrates the schema to {} at the first start (Flyway).".format(TARGET_MAJOR),
        )

    def discover_assetstore(self, cfg):
        a = {"dir": cfg.get("assetstore.dir"), "extra_dirs": [], "s3_enabled": False}
        self.d["assetstore"] = a
        for key in sorted(cfg.values):
            if re.match(r"^assetstore\.dir\.\d+$", key):
                a["extra_dirs"].append(cfg.get(key))
        a["s3_enabled"] = (cfg.get("assetstore.s3.enabled") or "").lower() == "true"
        stores = self.d["database"].get("bitstream_stores") or {}
        if a["s3_enabled"] or any(k not in ("0",) for k in stores):
            self.add(
                Finding.UNSUPPORTED,
                "assetstore",
                "Files in a store other than the local assetstore "
                "(S3 or store_number != 0: {}). The stack mounts only the local assetstore; S3 settings can "
                "be copied as assetstore.s3.* overrides, but this is not tested.".format(stores),
            )
        if a["extra_dirs"]:
            self.add(
                Finding.UNSUPPORTED,
                "assetstore",
                "Additional assetstore directories (DSpace 6 style): {}".format(", ".join(a["extra_dirs"])),
            )
        if not a["dir"] or not os.path.isdir(self.hp(a["dir"])):
            self.add(Finding.DECISION, "assetstore", "assetstore.dir {} not found on disk.".format(a["dir"]))
            return
        a["host_path"] = self.hp(a["dir"])
        a["size_bytes"], a["files"] = dir_size(a["host_path"])
        st = os.stat(a["host_path"])
        a["owner_uid"], a["owner_gid"] = st.st_uid, st.st_gid
        a["device"] = st.st_dev
        if self.d["database"].get("reachable"):
            missing = []
            for (iid,) in self.old_db.query("SELECT internal_id FROM bitstream WHERE NOT deleted AND store_number = 0"):
                if not os.path.exists(os.path.join(a["host_path"], asset_path(iid))):
                    missing.append(iid)
            a["missing_count"] = len(missing)
            a["missing_sample"] = missing[:1000]
            if missing:
                self.add(
                    Finding.DECISION,
                    "assetstore",
                    "{} files referenced by the old database are missing in the "
                    "assetstore already (e.g. {}): not a migration problem, but those bitstreams cannot be "
                    "downloaded (old or new).".format(len(missing), ", ".join(missing[:3])),
                )
        self.add(
            Finding.FOUND,
            "assetstore",
            "Assetstore {}: {} in {} files".format(a["dir"], human_size(a["size_bytes"]), a["files"]),
        )
        self.add(
            Finding.AUTO,
            "assetstore",
            "Bind-mounted into the stack where it is (docker-compose.adopt.yml, "
            "ASSETSTORE_DIR={}), no copy. Alternative: migrate --copy-assetstore copies it into the "
            "Docker volume (needs {} more).".format(a["host_path"], human_size(a["size_bytes"])),
        )

    def discover_solr(self, cfg):
        url = (cfg.get("solr.server") or "").rstrip("/")
        s = {"url": url, "cores": {}, "reachable": False}
        self.d["solr"] = s
        if not url:
            self.add(Finding.DECISION, "solr", "solr.server is not set in the old configuration.")
            return
        try:
            info = http_json(url + "/admin/info/system?wt=json")
            s["version"] = (info.get("lucene") or {}).get("solr-spec-version")
            s["solr_home"] = info.get("solr_home")
            status = http_json(url + "/admin/cores?action=STATUS&wt=json")
            for name, core in sorted((status.get("status") or {}).items()):
                index = core.get("index") or {}
                s["cores"][name] = {
                    "docs": index.get("numDocs"),
                    "size_bytes": index.get("sizeInBytes"),
                    "instance_dir": core.get("instanceDir"),
                }
            s["reachable"] = True
        except (urllib.error.URLError, OSError, ValueError) as exc:
            s["error"] = str(exc)
            self.add(
                Finding.DECISION,
                "solr",
                "Solr at {} is not reachable ({}). The statistics can only be "
                "exported from a running Solr: start it and run the report again.".format(url, exc),
            )
            return
        stats_cores = [n for n in s["cores"] if n == "statistics" or re.match(r"^statistics-\d{4}$", n)]
        s["statistics_cores"] = stats_cores
        s["statistics_docs"] = sum(s["cores"][n]["docs"] or 0 for n in stats_cores)
        s["statistics_bytes"] = sum(s["cores"][n]["size_bytes"] or 0 for n in stats_cores)
        authority = s["cores"].get("authority", {}).get("docs") or 0
        s["authority_docs"] = authority
        self.add(
            Finding.FOUND,
            "solr",
            "Solr {} at {}: cores {}".format(
                s.get("version"), url, ", ".join("{} ({} docs)".format(n, c["docs"]) for n, c in s["cores"].items())
            ),
        )
        self.add(
            Finding.AUTO,
            "solr",
            "Usage statistics: {} documents in {} -> solr-export-statistics on the old "
            "instance, solr-import-statistics into the stack ({}).".format(
                s["statistics_docs"], ", ".join(stats_cores) or "none", human_size(s["statistics_bytes"])
            ),
        )
        if authority:
            self.add(
                Finding.AUTO,
                "solr",
                "Authority core has {} documents: exported and imported like the statistics.".format(authority),
            )
        self.add(
            Finding.AUTO,
            "solr",
            "search, oai, suggestion, qaevent: not copied, rebuilt from the database "
            "(index-discovery -b, oai import -c).",
        )

    def discover_handle(self, cfg, processes):
        h = {
            "prefix": cfg.get("handle.prefix"),
            "canonical_prefix": cfg.get("handle.canonical.prefix"),
            "server_dir": None,
            "running": bool(processes["handle_server"]),
        }
        hs_dir = cfg.get("handle.dir") or os.path.join(self.d["dspace_dir"], "handle-server")
        if os.path.isfile(self.hp(os.path.join(hs_dir, "config.dct"))):
            h["server_dir"] = hs_dir
            h["files"] = sorted(os.listdir(self.hp(hs_dir)))
            h["config"] = parse_handle_config(read_text(self.hp(os.path.join(hs_dir, "config.dct"))) or "")
        self.d["handle"] = h
        if self.d["database"].get("reachable"):
            rows = self.old_db.query(
                "SELECT split_part(handle, '/', 1), count(*) FROM handle GROUP BY 1 ORDER BY 2 DESC"
            )
            h["prefixes_in_database"] = {r[0]: int(r[1]) for r in rows}
            known = set([h["prefix"]] + cfg.get_list("handle.additional.prefixes"))
            other = [p for p in h["prefixes_in_database"] if p not in known]
            h["additional_prefixes_needed"] = other
            if other:
                self.add(
                    Finding.AUTO,
                    "handle",
                    "The database also has handles with prefix(es) {} ({} handles) that "
                    "are not in handle.prefix/handle.additional.prefixes: they do not resolve now; the proposal "
                    "adds handle.additional.prefixes = {}.".format(
                        ", ".join(other),
                        sum(h["prefixes_in_database"][p] for p in other),
                        ", ".join(cfg.get_list("handle.additional.prefixes") + other),
                    ),
                )
        if h["prefix"] in (None, "123456789"):
            self.add(
                Finding.FOUND, "handle", "Handle prefix {} (the default: no registered prefix).".format(h["prefix"])
            )
        else:
            self.add(
                Finding.AUTO,
                "handle",
                "Handle prefix {} -> handle__P__prefix (handles stay the same).".format(h["prefix"]),
            )
        conf = h.get("config") or {}
        if h["server_dir"]:
            self.add(
                Finding.AUTO,
                "handle",
                "Handle server {} ({}, ports {}/tcp+udp, {}/http): the proposal copies the directory (keys, "
                "config.dct, siteinfo) into the stack's handle-server/ and sets HANDLE_SERVER_ENABLED={} "
                "(docs/handle-server.md).".format(
                    "running" if h["running"] else "configured but not running",
                    h["server_dir"],
                    conf.get("tcp_port") or "?",
                    conf.get("http_port") or "?",
                    1 if handle_server_wanted(h) else 0,
                ),
            )
            if not h["running"] and handle_server_wanted(h):
                self.add(
                    Finding.DECISION,
                    "handle",
                    "The handle server is set up for prefix {} but is not running now: HANDLE_SERVER_ENABLED=1 "
                    "all the same, so hdl.handle.net/{}/... keeps resolving after the move. Find out why it is "
                    "down (an update that moved [dspace] away stops it: delete_this_to_stop_server); set 0 only "
                    "if the prefix is not used any more.".format(h["prefix"], h["prefix"]),
                )
            if conf.get("storage_class") != "org.dspace.handle.HandlePlugin":
                self.add(
                    Finding.DECISION,
                    "handle",
                    "{}/config.dct does not use org.dspace.handle.HandlePlugin (storage_class {}): the stack's "
                    "handle server refuses to start with it. Add the plugin lines as bin/make-handle-config "
                    "does (docs/handle-server.md).".format(h["server_dir"], conf.get("storage_class")),
                )
        elif h["running"]:
            self.add(
                Finding.DECISION,
                "handle",
                "A handle server is running, but {}/config.dct was not found: copy its directory into the "
                "stack's handle-server/ by hand (docs/handle-server.md#adopting-an-existing-handle-server).".format(
                    hs_dir
                ),
            )

    def discover_auth(self, cfg):
        methods = [
            m.rsplit(".", 1)[-1] for m in cfg.get_list("plugin.sequence.org.dspace.authenticate.AuthenticationMethod")
        ]
        self.d["auth_methods"] = methods
        manual = [AUTH_MANUAL[m] for m in methods if m in AUTH_MANUAL]
        self.add(Finding.FOUND, "auth", "Authentication: {}".format(", ".join(methods) or "default (password)"))
        if manual:
            self.add(
                Finding.DECISION,
                "auth",
                "Needs manual attention: {}. Their settings are copied as "
                "overrides, but certificates, SP/IdP metadata and network access must be checked "
                "by hand.".format(", ".join(manual)),
            )

    def discover_mail(self, cfg):
        mail = {k: cfg.get(k) for k in MAIL_KEYS if cfg.get(k) is not None}
        if "mail.server.password" in mail:
            mail["mail.server.password"] = "***"
        self.d["mail"] = mail
        if cfg.get("mail.server") in (None, "", "smtp.example.com"):
            self.add(Finding.DECISION, "mail", "No mail server configured: set mail in make web-configure.")
        else:
            self.add(
                Finding.AUTO,
                "mail",
                "Mail via {}:{}, from {} -> mail__P__* overrides.".format(
                    cfg.get("mail.server"), cfg.get("mail.server.port") or 25, cfg.get("mail.from.address")
                ),
            )

    def discover_ui(self, processes):
        ui = {"dir": None}
        self.d["ui"] = ui
        candidates = []
        explicit = self.args.ui_dir or os.environ.get("ADOPT_UI_DIR")
        if explicit:
            candidates.append(explicit)
        for p in processes["node_ui"]:
            if p["cwd"]:
                candidates.append(p["cwd"])
            m = re.search(r"(\S+)/dist/server/main\.js", p["cmdline"])
            if m and m.group(1).startswith("/"):
                candidates.append(m.group(1))
        for dump in (
            glob.glob(self.hp("/home") + "/*/.pm2/dump.pm2")
            + glob.glob(self.hp("/root/.pm2/dump.pm2"))
            + glob.glob(self.hp("/opt") + "/*/.pm2/dump.pm2")
        ):
            try:
                apps = json.loads(read_text(dump) or "[]")
            except ValueError:
                continue
            for app in apps if isinstance(apps, list) else []:
                cwd = app.get("pm_cwd") or app.get("cwd")
                if cwd:
                    candidates.append(cwd)
                ui.setdefault("pm2_apps", []).append({"name": app.get("name"), "cwd": cwd, "dump": self.sp(dump)})
        for pattern in ("/opt/*.json", "/home/*/*.json", "/srv/*.json", "/dspace-angular*.json", "/root/*.json"):
            for f in glob.glob(self.hp(pattern)):
                text = read_text(f, 20000) or ""
                if "apps" in text and "main.js" in text:
                    for m in re.finditer(r'"cwd"\s*:\s*"([^"]+)"', text):
                        candidates.append(m.group(1))
        dd = self.d["dspace_dir"]
        candidates += COMMON_UI_DIRS + [
            dd.rstrip("/") + "-angular",
            os.path.join(os.path.dirname(dd), "dspace-angular"),
        ]
        for c in dict.fromkeys(candidates):
            hp = self.hp(c)
            if (
                os.path.isfile(os.path.join(hp, "config/config.prod.yml"))
                or os.path.isfile(os.path.join(hp, "dist/server/main.js"))
                or os.path.isfile(os.path.join(hp, "config/config.yml"))
            ):
                ui["dir"] = c
                break
        if not ui["dir"]:
            self.add(
                Finding.DECISION,
                "ui",
                "Angular UI not found (looked at pm2, node processes and common "
                "locations). Languages and theme: set them in make web-configure, or give --ui-dir.",
            )
            return
        hp = self.hp(ui["dir"])
        conf = {}
        for name in ("config.yml", "config.prod.yml"):
            text = read_text(os.path.join(hp, "config", name))
            if text:
                ui.setdefault("config_files", []).append("config/" + name)
                parsed = parse_yaml(text)
                if isinstance(parsed, dict):
                    conf.update(parsed)
        rest = conf.get("rest") or {}
        if isinstance(rest, dict) and rest.get("host"):
            ui["rest_url"] = "{}://{}:{}{}".format(
                "https" if rest.get("ssl") else "http",
                rest.get("host"),
                rest.get("port") or (443 if rest.get("ssl") else 80),
                rest.get("nameSpace") or "/server",
            )
        langs = conf.get("languages")
        if isinstance(langs, list):
            ui["languages"] = [
                x.get("code") for x in langs if isinstance(x, dict) and x.get("active", True) is not False
            ]
        ui["default_language"] = conf.get("defaultLanguage") or conf.get("fallbackLanguage")
        themes = conf.get("themes")
        if isinstance(themes, list):
            ui["themes"] = [x.get("name") for x in themes if isinstance(x, dict)]
        src_themes = os.path.join(hp, "src/themes")
        if os.path.isdir(src_themes):
            ui["source_themes"] = sorted(
                t for t in os.listdir(src_themes) if os.path.isdir(os.path.join(src_themes, t))
            )
        ui["has_source"] = os.path.isdir(os.path.join(hp, "src"))
        version = None
        pkg = read_text(os.path.join(hp, "package.json"))
        if pkg:
            try:
                version = json.loads(pkg).get("version")
            except ValueError:
                version = None
        ui["version"] = version
        self.add(
            Finding.FOUND,
            "ui",
            "Angular UI {} in {} (config: {}), languages {}, themes {}".format(
                version or "",
                ui["dir"],
                ", ".join(ui.get("config_files", [])) or "-",
                ",".join(ui.get("languages") or []) or "-",
                ",".join(t for t in ui.get("themes") or [] if t) or "-",
            ),
        )
        if ui.get("languages"):
            self.add(Finding.AUTO, "ui", "UI languages -> UI_LANGUAGES={}".format(",".join(ui["languages"])))
        custom = [t for t in (ui.get("themes") or []) if t and t not in ("dspace", "custom")]
        custom += [t for t in ui.get("source_themes") or [] if t not in ("dspace", "custom") and t not in custom]
        if custom:
            self.add(
                Finding.DECISION,
                "ui",
                "Custom Angular theme(s) {}: code, not configuration. The stack's "
                "UI uses its own theme; port colours and logo to site/ (branding, css), or the theme into "
                "images/frontend/overlay/ (a new stack version).".format(", ".join(custom)),
            )
        elif ui.get("has_source"):
            self.add(
                Finding.DECISION,
                "ui",
                "UI source tree present ({}/src): check for local changes (logo, "
                "src/assets/i18n, theme styles) to move into site/ by hand.".format(ui["dir"]),
            )

    def discover_cron(self):
        users = {"dspace", "tomcat", "tomcat9", "tomcat10", "root", "solr"}
        owner = self.owner_name(self.hp(self.d["dspace_dir"]))
        if owner:
            users.add(owner)
        files = []
        for u in sorted(users):
            files += [("/var/spool/cron/crontabs/" + u, u), ("/var/spool/cron/" + u, u)]
        files.append(("/etc/crontab", None))
        files += [(self.sp(f), None) for f in sorted(glob.glob(self.hp("/etc/cron.d") + "/*"))]
        entries = []
        for path, user in files:
            text = read_text(self.hp(path))
            if not text:
                continue
            for line in text.splitlines():
                s = line.strip()
                if not s or s.startswith("#") or "dspace" not in s.lower():
                    continue
                m = re.search(r"bin/dspace\s+([\w-]+)", s)
                cmd = m.group(1) if m else None
                entries.append(
                    {
                        "file": path,
                        "user": user,
                        "line": s,
                        "command": cmd,
                        "stack": CRONICLE_DEFAULTS.get(cmd) if cmd else None,
                    }
                )
        self.d["cron"] = entries
        if entries:
            covered = [e for e in entries if e["stack"]]
            other = [e for e in entries if not e["stack"]]
            self.add(
                Finding.FOUND,
                "cron",
                "{} cron lines with DSpace commands ({} covered by Cronicle's default tasks).".format(
                    len(entries), len(covered)
                ),
            )
            for e in other:
                self.add(
                    Finding.DECISION,
                    "cron",
                    "Not in the default Cronicle tasks, add it in the panel if still needed: {} ({})".format(
                        e["line"], e["file"]
                    ),
                )

    def owner_name(self, path):
        try:
            uid = os.stat(path).st_uid
        except FileNotFoundError:
            return None
        for line in (read_text(self.hp("/etc/passwd")) or "").splitlines():
            parts = line.split(":")
            if len(parts) > 2 and parts[2] == str(uid):
                return parts[0]
        return None

    def discover_proxy(self):
        host = urllib.parse.urlparse(self.d["site"].get("ui_url") or "").hostname
        vhosts = []
        patterns = [
            "/etc/nginx/sites-enabled/*",
            "/etc/nginx/conf.d/*.conf",
            "/etc/apache2/sites-enabled/*",
            "/etc/httpd/conf.d/*.conf",
            "/etc/httpd/sites-enabled/*",
        ]
        for pattern in patterns:
            for f in sorted(glob.glob(self.hp(pattern))):
                text = read_text(f) or ""
                names = re.findall(r"^\s*(?:server_name|ServerName|ServerAlias)\s+([^;\n]+)", text, re.M)
                names = [n for chunk in names for n in chunk.split()]
                if host and host not in names:
                    continue
                certs = re.findall(r"^\s*(?:ssl_certificate|SSLCertificateFile)\s+([^;\s]+)", text, re.M)
                vhosts.append(
                    {
                        "file": self.sp(f),
                        "server": "nginx" if "nginx" in f else "apache",
                        "names": names,
                        "certificates": sorted(set(certs)),
                        "proxies_to": sorted(
                            set(re.findall(r"(?:proxy_pass|ProxyPass\S*\s+\S+)\s+(https?://[^;\s]+)", text))
                        ),
                    }
                )
        le = self.hp("/etc/letsencrypt/live/" + host) if host else None
        self.d["proxy"] = {
            "host": host,
            "vhosts": vhosts,
            "letsencrypt": self.sp(le) if le and os.path.isdir(le) else None,
        }
        if vhosts:
            v = vhosts[0]
            self.add(
                Finding.DECISION,
                "proxy",
                "{} serves {} ({}, certificates: {}). Either stop it and let the "
                "stack's Caddy take ports 80/443 (automatic Let's Encrypt), or keep it and proxy to the stack "
                "on a local port (HTTP_PORT=127.0.0.1:8080, see docs/adopt.md#front-proxy).".format(
                    v["server"], host, v["file"], ", ".join(v["certificates"]) or "none"
                ),
            )
        elif host:
            self.add(Finding.FOUND, "proxy", "No Apache/nginx virtual host for {} found.".format(host))

    def discover_services(self, processes, units):
        stop = []
        running = {k: len(v) for k, v in processes.items() if v}
        names = [u["unit"] for u in units]
        kinds = (
            (r"pm2|angular|dspace-ui", "Angular UI (pm2/node)"),
            (r"handle", "handle server"),
            (r"^tomcat", "Tomcat (DSpace REST API)"),
            (r"dspace", "DSpace REST API"),
        )
        for n in names:
            for pattern, what in kinds:
                if re.search(pattern, n, re.I):
                    if what == "handle server":
                        # Disabled too: at the next boot it would take port 2641 from the
                        # stack's handle server (a unit with Restart= keeps trying).
                        stop.append(
                            {
                                "unit": n,
                                "what": what,
                                "command": "systemctl disable --now " + n,
                                "start": "systemctl enable --now " + n,
                            }
                        )
                    else:
                        stop.append({"unit": n, "what": what, "command": "systemctl stop " + n})
                    break
        units_text = " ".join(names)
        if processes["tomcat"] and not re.search(r"tomcat|dspace", units_text, re.I):
            for p in processes["tomcat"]:
                m = re.search(r"-Dcatalina\.base=(\S+)", p["cmdline"])
                stop.append(
                    {
                        "unit": None,
                        "what": "Tomcat (pid {}, no systemd unit found)".format(p["pid"]),
                        "command": (m.group(1) + "/bin/shutdown.sh") if m else "kill {}".format(p["pid"]),
                    }
                )
        if processes["pm2"] and not any("pm2" in (s["unit"] or "") for s in stop):
            uid = processes["pm2"][0]["uid"]
            user = self.user_by_uid(uid) or "dspace"
            stop.append(
                {
                    "unit": None,
                    "what": "Angular UI (pm2 of {})".format(user),
                    "command": "sudo -u {} pm2 stop all".format(user),
                }
            )
        # A handle server started with bin/start-handle-server (nohup, no unit):
        # it holds port 2641, which the stack's handle server needs.
        if processes["handle_server"] and not any(s["what"] == "handle server" for s in stop):
            for p in processes["handle_server"]:
                user = self.user_by_uid(p["uid"]) or "dspace"
                stop.append(
                    {
                        "unit": None,
                        "what": "handle server (pid {}, no systemd unit found)".format(p["pid"]),
                        "command": "kill {}".format(p["pid"]),
                        "start": "sudo -u {} {}/bin/start-handle-server".format(user, self.d["dspace_dir"]),
                    }
                )
        solr_units = [n for n in names if re.search(r"solr", n, re.I)]
        self.d["services"] = {
            "running": running,
            "stop_commands": stop,
            "solr_stop": ["systemctl stop " + n for n in solr_units]
            or (["solr stop -all   # as the solr user"] if processes["solr"] else []),
            "start_commands": [
                s.get("start") or s["command"].replace(" stop ", " start ").replace("pm2 stop all", "pm2 resurrect")
                for s in stop
            ],
        }
        if running:
            self.add(
                Finding.FOUND,
                "services",
                "Running now: {}".format(", ".join("{} x{}".format(k, v) for k, v in sorted(running.items()))),
            )

    def user_by_uid(self, uid):
        for line in (read_text(self.hp("/etc/passwd")) or "").splitlines():
            parts = line.split(":")
            if len(parts) > 2 and uid is not None and parts[2] == str(uid):
                return parts[0]
        return None

    def discover_space(self):
        work = os.path.join(REPO, "adopt")
        probe = work if os.path.isdir(work) else REPO
        space = {"workdir": work, "workdir_free": shutil.disk_usage(probe).free}
        if shutil.which("docker"):
            proc = run(["docker", "info", "--format", "{{.DockerRootDir}}"], check=False)
            root = proc.stdout.strip() if proc.returncode == 0 else ""
            if root and os.path.isdir(root):
                space["docker_root"] = root
                space["docker_free"] = shutil.disk_usage(root).free
            elif root:
                space["docker_root"] = root  # not readable from here; assume the same disk as the workdir
        self.d["space"] = space

    def estimate(self):
        db = self.d["database"]
        solr = self.d["solr"]
        a = self.d["assetstore"]
        db_bytes = db.get("size_bytes") or 0
        items = ((db.get("counts") or {}).get("items_all")) or 0
        stats = solr.get("statistics_docs") or 0
        # Rough rates of a small server (SSD); the report says they are rough.
        t = {
            "pg_dump": db_bytes / 40e6,
            "restore_and_migrate": db_bytes / 15e6 + 120,
            "statistics_export_import": stats / 4000.0 + solr.get("authority_docs", 0) / 4000.0,
            "reindex_search": items / 20.0 + 30,
            "reindex_oai": items / 80.0 + 20,
            "assetstore_copy_if_chosen": (a.get("size_bytes") or 0) / 150e6,
        }
        downtime = sum(v for k, v in t.items() if k != "assetstore_copy_if_chosen") + 300
        space_needed = {
            "dump": int(db_bytes * 0.5) + (solr.get("statistics_bytes") or 0),
            "new_database": int(db_bytes * 1.2),
            "new_solr": int((solr.get("statistics_bytes") or 0) * 1.5 + items * 30000),
            "assetstore_copy_if_chosen": a.get("size_bytes") or 0,
        }
        self.d["estimate"] = {
            "seconds": {k: int(v) for k, v in t.items()},
            "downtime_seconds": int(downtime),
            "bytes": space_needed,
            "bytes_total_bind_mount": sum(v for k, v in space_needed.items() if "copy" not in k),
        }
        free = self.d["space"].get("docker_free") or self.d["space"]["workdir_free"]
        need = self.d["estimate"]["bytes_total_bind_mount"]
        if free < need * 1.2:
            self.add(
                Finding.DECISION,
                "space",
                "Free space {} is tight for the {} needed (dump, new database, Solr).".format(
                    human_size(free), human_size(need)
                ),
            )


# ----------------------------------------------------- config diff vs upstream


def fetch_upstream(version, relpath, cache_dir, offline):
    """Upstream file of DSpace <version> (raw GitHub), cached; None if absent."""
    cache = os.path.join(cache_dir, "dspace-" + version, relpath)
    missing = cache + ".404"
    if os.path.exists(cache):
        with open(cache, "rb") as fh:
            return fh.read()
    if os.path.exists(missing) or offline:
        return None
    url = UPSTREAM_RAW.format(version=version, path=urllib.parse.quote(relpath))
    try:
        data = http_get(url, timeout=30, binary=True)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            os.makedirs(os.path.dirname(missing), exist_ok=True)
            open(missing, "w").close()
            return None
        raise
    os.makedirs(os.path.dirname(cache), exist_ok=True)
    with open(cache, "wb") as fh:
        fh.write(data)
    return data


def normalise(data):
    text = data.decode("utf-8", "replace") if isinstance(data, bytes) else data
    return "\n".join(line.rstrip() for line in text.replace("\r\n", "\n").strip().splitlines())


def upstream_version_tag(version):
    """dspace-api 7.6 -> tag dspace-7.6, 7.6.1 -> dspace-7.6.1."""
    parts = version.split(".")
    if len(parts) == 3 and parts[2] == "0":
        return ".".join(parts[:2])
    return version


class ConfigDiff:
    """Differences of the old [dspace]/config from upstream DSpace of the same version."""

    def __init__(self, disc, offline, cache_dir):
        self.disc = disc
        self.offline = offline
        self.cache_dir = cache_dir
        self.config_dir = disc.hp(os.path.join(disc.d["dspace_dir"], "config"))
        self.version = upstream_version_tag(disc.d["version"])
        self.upstream_ok = None

    def _fetch_many(self, rels):
        out = {}

        def one(rel):
            return rel, fetch_upstream(self.version, rel, self.cache_dir, self.offline)

        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            for rel, data in pool.map(one, rels):
                out[rel] = data
        return out

    def check_upstream(self):
        if self.offline:
            self.upstream_ok = False
            return False
        try:
            self.upstream_ok = fetch_upstream(self.version, "dspace.cfg", self.cache_dir, False) is not None
        except (urllib.error.URLError, OSError) as exc:
            NOTES.append(
                "upstream DSpace {} configuration not available ({}): only local.cfg is used".format(self.version, exc)
            )
            self.upstream_ok = False
        return self.upstream_ok

    def changed_keys(self):
        """{key: {"value": effective raw value, "source": file, "upstream": raw or None}}."""
        cfg = self.disc.cfg
        out = {}
        local = cfg.file_values.get("local.cfg", {})
        upstream_all = {}
        if self.check_upstream():
            rels = [f for f in cfg.files if f != "local.cfg"]
            upstream = self._fetch_many(rels)
            for data in upstream.values():
                for k, v in parse_properties((data or b"").decode("utf-8", "replace")):
                    upstream_all.setdefault(k, []).append(v)
        for key, vals in local.items():
            if upstream_all.get(key) == vals:
                continue  # local.cfg repeats the default
            out[key] = {"value": vals, "source": "local.cfg", "upstream": upstream_all.get(key)}
        if self.upstream_ok:
            for rel in rels:
                data = upstream.get(rel)
                old_vals = cfg.file_values.get(rel, {})
                up_vals = {}
                if data is not None:
                    for k, v in parse_properties(data.decode("utf-8", "replace")):
                        if k != "include":
                            up_vals.setdefault(k, []).append(v)
                for key, vals in old_vals.items():
                    if key in local:
                        continue
                    if up_vals.get(key) != vals:
                        out[key] = {"value": vals, "source": rel, "upstream": up_vals.get(key)}
                for key in up_vals:
                    if key not in old_vals and key not in local and key not in out:
                        out[key] = {"value": None, "source": rel, "upstream": up_vals[key], "removed": True}
        return out

    def changed_files(self):
        """[(relpath, status)] for non-.cfg files: modified / added / not-compared."""
        rels = []
        for pattern in CONFIG_FILE_GLOBS:
            for f in sorted(glob.glob(os.path.join(self.config_dir, pattern))):
                if os.path.isfile(f) and not f.endswith(IGNORED_SUFFIXES) and not f.endswith(".cfg"):
                    rels.append(os.path.relpath(f, self.config_dir))
        if not self.upstream_ok:
            return [
                (r, "not-compared")
                for r in rels
                if r in ("item-submission.xml", "submission-forms.xml", "default.license")
            ]
        upstream = self._fetch_many(rels)
        out = []
        for rel in rels:
            with open(os.path.join(self.config_dir, rel), "rb") as fh:
                local = fh.read()
            up = upstream.get(rel)
            if up is None:
                out.append((rel, "added"))
            elif normalise(local) not in (normalise(up), normalise(self.filtered(up))):
                out.append((rel, "modified"))
        return out

    def filtered(self, data):
        """Upstream file as the installer writes it (${dspace.dir} filled in at build time)."""
        return data.replace(b"${dspace.dir}", self.disc.d["dspace_dir"].encode())

    def file_diff(self, rel):
        up = fetch_upstream(self.version, rel, self.cache_dir, self.offline) or b""
        with open(os.path.join(self.config_dir, rel), "rb") as fh:
            local = fh.read()
        if b"${dspace.dir}" in up and b"${dspace.dir}" not in local:
            up = self.filtered(up)
        a = normalise(up).splitlines()
        b = normalise(local).splitlines()
        return "\n".join(
            difflib.unified_diff(
                a, b, "upstream DSpace {}/{}".format(self.version, rel), "old installation/" + rel, lineterm=""
            )
        )


def target_config_keys(cache_dir):
    """Keys known to DSpace 10 (incl. commented examples), from the stack's backend image."""
    out_dir = os.path.join(cache_dir, "target-config")
    marker = os.path.join(out_dir, ".done")
    if not os.path.exists(marker):
        image = stack_image("backend")
        if not image or not shutil.which("docker"):
            return None
        os.makedirs(out_dir, exist_ok=True)
        proc = subprocess.run(
            [
                "docker",
                "run",
                "--rm",
                "--entrypoint",
                "tar",
                image,
                "-C",
                "/dspace/config",
                "-cf",
                "-",
                "dspace.cfg",
                "modules",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        if proc.returncode != 0:
            NOTES.append(
                "cannot read the DSpace {} configuration from {}: {}".format(
                    TARGET_MAJOR, image, proc.stderr.decode("utf-8", "replace").strip()[-300:]
                )
            )
            return None
        tar = subprocess.run(["tar", "-C", out_dir, "-xf", "-"], input=proc.stdout, stderr=subprocess.PIPE)
        if tar.returncode != 0:
            return None
        open(marker, "w").close()
    keys = set()
    for f in [os.path.join(out_dir, "dspace.cfg")] + glob.glob(os.path.join(out_dir, "modules", "*.cfg")):
        for line in (read_text(f) or "").splitlines():
            m = re.match(r"^\s*#?\s*([A-Za-z][\w.\-]*\.[\w.\-]+)\s*=", line)
            if m:
                keys.add(m.group(1))
    return keys


def stack_image(service):
    proc = (
        run(
            ["docker", "compose", "--profile", "tools", "config", "--images", service],
            check=False,
            cwd=REPO,
            env={
                "DSPACE_PUBLIC_URL": os.environ.get("DSPACE_PUBLIC_URL", "http://x"),
                "POSTGRES_PASSWORD": "x",
                "CRON_SECRET_KEY": "x",
                "MCP_SECRET_KEY": "x",
            },
        )
        if shutil.which("docker")
        else None
    )
    if proc is not None and proc.returncode == 0 and proc.stdout.strip():
        return proc.stdout.strip().splitlines()[0]
    text = read_text(os.path.join(REPO, "docker-compose.yml")) or ""
    m = re.search(r"image: \$\{IMAGE_REGISTRY:-([^}]+)\}/dspace-" + service + r":(\S+)", text)
    return "{}/dspace-{}:{}".format(m.group(1), service, m.group(2)) if m else None


# ------------------------------------------------------------------- report

CATEGORY_TITLES = [
    (Finding.FOUND, "Found"),
    (Finding.AUTO, "Migrated automatically"),
    (Finding.DECISION, "Needs a decision / manual attention"),
    (Finding.UNSUPPORTED, "Not supported"),
]


def render_report(d):
    out = [
        "DSpace adoption report ({}), {}".format(
            d["generated"], "root " + d["root"] if d["root"] != "/" else "this server"
        ),
        "=" * 72,
        "",
    ]
    for cat, title in CATEGORY_TITLES:
        items = [f for f in d["findings"] if f["category"] == cat]
        out.append("{} ({})".format(title, len(items)))
        out.append("-" * len(out[-1]))
        for f in items:
            out.append("  * [{}] {}".format(f["area"], f["message"]))
        if not items:
            out.append("  (none)")
        out.append("")
    e = d.get("estimate")
    if e:
        s = e["seconds"]
        out.append("Estimate (rough; a small server with an SSD)")
        out.append("--------")
        out.append(
            "  Downtime (old services stopped until the new stack serves): about {}".format(
                human_time(e["downtime_seconds"])
            )
        )
        for key, label in (
            ("pg_dump", "database dump"),
            ("restore_and_migrate", "restore + schema migration"),
            ("statistics_export_import", "statistics export + import"),
            ("reindex_search", "search index rebuild"),
            ("reindex_oai", "OAI index rebuild"),
            ("assetstore_copy_if_chosen", "assetstore copy (only with --copy-assetstore)"),
        ):
            out.append("    {:<48} {}".format(label, human_time(s[key])))
        b = e["bytes"]
        sp = d.get("space", {})
        out.append(
            "  Disk space: {} (dump {}, new database {}, new Solr {}){}".format(
                human_size(e["bytes_total_bind_mount"]),
                human_size(b["dump"]),
                human_size(b["new_database"]),
                human_size(b["new_solr"]),
                "; +{} with --copy-assetstore".format(human_size(b["assetstore_copy_if_chosen"])),
            )
        )
        out.append(
            "  Free: {} in {}{}".format(
                human_size(sp.get("workdir_free")),
                sp.get("workdir"),
                ", {} in {}".format(human_size(sp["docker_free"]), sp["docker_root"]) if sp.get("docker_free") else "",
            )
        )
        out.append("")
    svc = d.get("services") or {}
    if svc.get("stop_commands"):
        out.append("Old services that migrate stops (after confirmation)")
        out.append("--------")
        for s in svc["stop_commands"]:
            out.append("  {:<40} # {}".format(s["command"], s["what"]))
        out.append("")
    if d.get("notes"):
        out.append("Notes")
        out.append("-----")
        for n in d["notes"]:
            out.append("  - " + n)
        out.append("")
    out.append(
        "Next: make adopt-propose (proposal of .env and site/), review it in make web-configure, "
        "then make adopt. See docs/adopt.md."
    )
    return "\n".join(out)


# ------------------------------------------------------------------ propose


def env_escape(value):
    value = value.replace("\n", " ")
    return value.replace("$", "$$")


def set_env_line(lines, key, value, comment=None):
    """Set KEY=value in the .env lines: replace, uncomment, or append."""
    new = "{}={}".format(key, env_escape(value))
    for i, line in enumerate(lines):
        if re.match(r"^{}=".format(re.escape(key)), line):
            lines[i] = new
            return
    for i, line in enumerate(lines):
        if re.match(r"^#\s*{}=".format(re.escape(key)), line):
            lines[i] = new
            return
    if comment:
        lines.append("# " + comment)
    lines.append(new)


def cfg_key_to_env(key):
    return key.replace(".", "__P__").replace("-", "__D__")


def propose(args, disc, d):
    work = os.path.join(REPO, "adopt")
    out = os.path.abspath(args.out or os.path.join(work, "proposal"))
    if os.path.exists(out):
        shutil.rmtree(out)  # our own staging directory, regenerated every time
    site = os.path.join(out, "site")
    shutil.copytree(os.path.join(REPO, "site.example"), site)
    diff = disc.config_diff
    changed = d["config_diff"]["keys"]
    target_keys = target_config_keys(os.path.join(work, "upstream"))
    cfg = disc.cfg
    dspace_dir = d["dspace_dir"]

    with open(os.path.join(REPO, ".env.example"), encoding="utf-8") as fh:
        lines = fh.read().splitlines()
    for key in ("POSTGRES_PASSWORD", "CRON_SECRET_KEY", "MCP_SECRET_KEY", "TWO_FACTOR_KEY"):
        set_env_line(lines, key, secrets.token_hex(32 if key != "POSTGRES_PASSWORD" else 24))
    set_env_line(lines, "CRON_ADMIN_PASSWORD", secrets.token_hex(12))
    # The old site ran dspace-angular and its UI settings are Angular's: keep
    # that UI (docs/frontend.md); .env.example's FRONTEND=plain is for new sites.
    set_env_line(lines, "FRONTEND", "angular")
    # Its items were described with upstream's subject vocabulary (srsc) and its
    # visitors know that browse; .env.example's dyscypliny is for new sites
    # (docs/site.md#subject-vocabulary).
    set_env_line(lines, "SUBJECT_VOCABULARY", "srsc")
    ui_url = (cfg.get("dspace.ui.url") or "").rstrip("/")
    if ui_url:
        set_env_line(lines, "DSPACE_PUBLIC_URL", ui_url)
    if cfg.get("dspace.name"):
        set_env_line(lines, "dspace__P__name", cfg.get("dspace.name"))
    if cfg.get("mail.admin"):
        set_env_line(lines, "ADMIN_EMAIL", cfg.get("mail.admin"))
    ui = d.get("ui") or {}
    langs = ui.get("languages") or [x.split("_")[0] for x in cfg.get_list("webui.supported.locales")]
    if langs:
        set_env_line(lines, "UI_LANGUAGES", ",".join(dict.fromkeys(langs)))
    default_lang = ui.get("default_language") or (cfg.get("default.locale") or "").split("_")[0]
    if default_lang:
        set_env_line(lines, "UI_DEFAULT_LANGUAGE", default_lang)
        set_env_line(lines, "ADMIN_LANGUAGE", default_lang)

    # Assetstore: bind mount of the old directory.
    a = d.get("assetstore") or {}
    if a.get("host_path"):
        set_env_line(
            lines,
            "ASSETSTORE_DIR",
            a["host_path"],
            comment="Assetstore of the old installation, mounted in place (docker-compose.adopt.yml)",
        )
        compose_files = ["docker-compose.yml", "docker-compose.adopt.yml"]
        proxy = d.get("proxy") or {}
        if proxy.get("vhosts"):
            lines += [
                "",
                "# The old {} serves {} ({}). Either stop it (Caddy takes 80/443 and gets a certificate),".format(
                    proxy["vhosts"][0]["server"], proxy.get("host"), proxy["vhosts"][0]["file"]
                ),
                "# or keep it and point it at the stack on a local port (docs/adopt.md#front-proxy):",
                "# CADDY_SITE_ADDRESS=:80",
                "# HTTP_PORT=127.0.0.1:8080",
                "# HTTPS_PORT=127.0.0.1:8443",
            ]
        set_env_line(
            lines,
            "COMPOSE_FILE",
            ":".join(compose_files),
            comment="Stack files: the adopt override mounts ASSETSTORE_DIR (+ docker-compose.behind-proxy.yml if used)",
        )

    handle = d.get("handle") or {}
    for key, value, comment in handle_settings(handle):
        set_env_line(lines, key, value, comment=comment)
    if handle.get("server_dir"):
        # Keys, config.dct, siteinfo: what the registered prefix is tied to.
        hs_out = os.path.join(out, "handle-server")
        shutil.copytree(disc.hp(handle["server_dir"]), hs_out, ignore=shutil.ignore_patterns(*HANDLE_DIR_IGNORE))
        os.chmod(hs_out, 0o700)
    if handle.get("additional_prefixes_needed"):
        set_env_line(
            lines,
            "handle__P__additional__P__prefixes",
            ", ".join(cfg.get_list("handle.additional.prefixes") + handle["additional_prefixes_needed"]),
            comment="Other handle prefixes found in the database (so that they resolve)",
        )
        changed.pop("handle.additional.prefixes", None)

    adopted, decisions, skipped = [], [], []
    for key in sorted(changed):
        info = changed[key]
        if key in WIRING_KEYS or key in MAPPED_KEYS:
            skipped.append((key, "set by the stack" if key in WIRING_KEYS else "mapped to a stack setting"))
            continue
        if info.get("removed"):
            decisions.append(
                (
                    key,
                    None,
                    "in upstream {} but missing in the old {} (deleted on purpose?)".format(
                        diff.version, info["source"]
                    ),
                )
            )
            continue
        value = ", ".join(info["value"])
        resolved = cfg.resolve(value)
        if dspace_dir in resolved or re.search(r"(^|[\s=,])/(?!dspace\b)(etc|home|opt|srv|var|usr|data)/", resolved):
            decisions.append((key, value, "points into the old file system"))
            continue
        if (
            target_keys is not None
            and key not in target_keys
            and not key.startswith(("plugin.", "event.", "authentication-", "mail.", "webui.", "handle."))
        ):
            decisions.append(
                (key, value, "not in the DSpace {} configuration (renamed or removed?)".format(TARGET_MAJOR))
            )
            continue
        adopted.append((key, value, info["source"]))
    lines += [
        "",
        "# --- Adopted from the old installation ({} {}, make adopt-propose {}) ---".format(
            dspace_dir, d["version"], d["generated"][:10]
        ),
        "# Keys that differ from upstream DSpace {} defaults or are set in its local.cfg.".format(diff.version),
    ]
    for key, value, _source in adopted:
        if key in MAIL_KEYS or key.startswith("handle."):
            set_env_line(lines, cfg_key_to_env(key), value)
        else:
            lines.append("{}={}".format(cfg_key_to_env(key), env_escape(value)))
    if decisions:
        lines += ["", "# --- Needs a decision: commented out (see adopt/proposal/README.txt) ---"]
        for key, value, why in decisions:
            lines.append("# {}: {}".format(key, why))
            if value is not None:
                lines.append("# {}={}".format(cfg_key_to_env(key), env_escape(value)))
    os.makedirs(out, exist_ok=True)
    env_path = os.path.join(out, ".env")
    with open(env_path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    os.chmod(env_path, 0o600)

    # site/: customised config files, licence.
    files = [(f["path"], f["status"]) for f in d["config_diff"]["files"]]
    diffs_dir = os.path.join(out, "diffs")
    site_files = []
    review = []
    for rel, status in files:
        src = os.path.join(diff.config_dir, rel)
        dest_rel, _active, note = site_config_destination(rel)
        dest = os.path.join(site, dest_rel)
        if REVIEW_CONFIG_FILES.match(rel):
            review.append((rel, os.path.relpath(dest, out)))
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.copyfile(src, dest)
        site_files.append((rel, status, os.path.relpath(dest, out), note))
        if status == "modified":
            os.makedirs(os.path.dirname(os.path.join(diffs_dir, rel)), exist_ok=True)
            with open(os.path.join(diffs_dir, rel + ".diff"), "w", encoding="utf-8") as fh:
                fh.write(diff.file_diff(rel) + "\n")

    readme = [
        "Proposal for adopting {} (DSpace {}), generated {}.".format(dspace_dir, d["version"], d["generated"]),
        "",
        "Review it, then install it (make adopt-propose INSTALL=1 copies .env and site/ into the",
        "stack directory when they do not exist yet) and adjust it in make web-configure.",
        "",
        "Settings taken over into .env ({}):".format(len(adopted)),
    ]
    readme += ["  {} = {}   [{}]".format(k, "***" if "password" in k or "secret" in k else v, s) for k, v, s in adopted]
    readme += ["", "Needs a decision (commented out in .env) ({}):".format(len(decisions))]
    readme += ["  {} = {}   -- {}".format(k, v, why) for k, v, why in decisions]
    readme += ["", "Not taken over (the stack sets them) ({}):".format(len(skipped))]
    readme += ["  {}   -- {}".format(k, why) for k, why in skipped]
    readme += [
        "",
        "Configuration files that differ from upstream DSpace {} ({}):".format(diff.version, len(site_files)),
    ]
    readme += ["  {:<45} {:<12} -> {}  ({})".format(r, st, dest, note) for r, st, dest, note in site_files]
    if not diff.upstream_ok:
        readme += [
            "",
            "NOTE: the upstream configuration of DSpace {} could not be downloaded (--offline or no".format(
                diff.version
            ),
            "network): only local.cfg was used, and other files were not compared.",
        ]
    if review:
        readme += [
            "",
            "WARNING: customised submission forms are NOT enabled ({}).".format(", ".join(r for r, _ in review)),
            "Review them before enabling: DSpace {} refuses invalid forms and the backend then does not".format(
                TARGET_MAJOR
            ),
            "start. Port your changes (diffs/ shows them) onto the DSpace {} default files, test on a".format(
                TARGET_MAJOR
            ),
            "copy, then enable by renaming, e.g.:",
        ]
        readme += ["  mv {} {}".format(dest, dest[: -len(".example")]) for _, dest in review]
        readme += ["and restart the backend (docker compose restart backend cron)."]
    hs = handle.get("server_dir")
    if hs:
        readme += [
            "",
            "Handle server: {} copied into handle-server/ (keys, config.dct, siteinfo; without logs).".format(hs),
            "  {}".format(
                "HANDLE_SERVER_ENABLED=1: the old one was running; the stack runs it after make adopt."
                if handle.get("running")
                else "HANDLE_SERVER_ENABLED=0: the old one was not running; set 1 to run it in the stack."
            ),
            "  INSTALL=1 puts it at ./handle-server (HANDLE_SERVER_DIR); by hand: cp -a handle-server <stack>/.",
            "  The old server must be stopped first (port {}); see docs/handle-server.md.".format(
                ((handle.get("config") or {}).get("tcp_port")) or "2641"
            ),
        ]
    readme += ["", "Diffs of modified files: diffs/."]
    with open(os.path.join(out, "README.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(readme) + "\n")
    summary = {
        "out": out,
        "adopted": len(adopted),
        "decisions": len(decisions),
        "skipped": len(skipped),
        "files": site_files,
        "review_before_enabling": [r for r, _ in review],
        "handle_server": bool(hs),
        "upstream_compared": diff.upstream_ok,
    }
    with open(os.path.join(out, "proposal.json"), "w", encoding="utf-8") as fh:
        json.dump(summary, fh, indent=2)
    print("\n".join(readme))
    print(
        "\nProposal written to {}/ (.env, site/, {}README.txt, diffs/).".format(out, "handle-server/, " if hs else "")
    )
    if args.install:
        install_proposal(out)
    return summary


def install_proposal(out):
    env_dst = os.path.join(REPO, ".env")
    site_dst = os.path.join(REPO, "site")
    if os.path.exists(env_dst) or os.path.exists(site_dst):
        raise AdoptError(
            ".env or site/ already exists in {}: not overwriting. Merge {}/.env and {}/site by "
            "hand (or move the old ones away).".format(REPO, out, out)
        )
    shutil.copyfile(os.path.join(out, ".env"), env_dst)
    os.chmod(env_dst, 0o600)
    shutil.copytree(os.path.join(out, "site"), site_dst)
    installed = ".env and site/"
    hs_src = os.path.join(out, "handle-server")
    hs_dst = os.path.join(REPO, "handle-server")
    if os.path.isdir(hs_src):
        if os.path.exists(hs_dst):
            print("NOTE: {} already exists, not touching it; the old handle server is in {}.".format(hs_dst, hs_src))
        else:
            shutil.copytree(hs_src, hs_dst)
            os.chmod(hs_dst, 0o700)
            installed += " and handle-server/"
    print("Installed {} into {}. Next: make web-configure, then make adopt.".format(installed, REPO))


# ------------------------------------------------------------------ migrate


def read_env_file(path):
    out = {}
    for line in (read_text(path) or "").splitlines():
        m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)=(.*)$", line)
        if m:
            out[m.group(1)] = m.group(2).replace("$$", "$")
    return out


def compose_cmd():
    return ["docker", "compose"]


def stack_sql(sql):
    proc = run(
        compose_cmd()
        + [
            "exec",
            "-T",
            "db",
            "psql",
            "-U",
            "dspace",
            "-d",
            "dspace",
            "-X",
            "-At",
            "-F",
            "\t",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            sql,
        ],
        cwd=REPO,
    )
    return [line.split("\t") for line in proc.stdout.splitlines() if line != ""]


def stack_scalar(sql):
    rows = stack_sql(sql)
    return rows[0][0] if rows else None


def stack_exec(service, shell_cmd):
    return run(compose_cmd() + ["exec", "-T", service, "sh", "-c", shell_cmd], cwd=REPO, check=False)


def export_statistics_http(solr_url, cores, out_dir):
    """Same CSV files as solr-export-statistics (one file per month and core, 10000 rows each).

    Returns the files written, per core: {"statistics-2024": [path, ...]}.
    """
    written = {}
    for core in cores:
        written[core] = []
        base = solr_url.rstrip("/") + "/" + core
        index = core.split("-")[0]  # statistics-2019 is imported into statistics
        suffix = "" if core == index else "_" + core.split("-", 1)[1]
        time_field = "time" if index == "statistics" else "last_modified_date"
        stats = http_json(base + "/select?q=*:*&rows=0&wt=json&stats=true&stats.field=" + time_field)
        tinfo = ((stats.get("stats") or {}).get("stats_fields") or {}).get(time_field) or {}
        if not tinfo.get("min"):
            continue
        q = urllib.parse.urlencode(
            [
                ("q", "*:*"),
                ("rows", 0),
                ("wt", "json"),
                ("facet", "true"),
                ("facet.range", time_field),
                ("facet.range.start", tinfo["min"] + "/MONTH"),
                ("facet.range.end", "NOW/MONTH+1MONTH"),
                ("facet.range.gap", "+1MONTH"),
                ("facet.mincount", 1),
            ]
        )
        facets = http_json(base + "/select?" + q)["facet_counts"]["facet_ranges"][time_field]["counts"]
        for month, count in zip(facets[0::2], facets[1::2]):
            for start in range(0, count, 10000):
                params = urllib.parse.urlencode(
                    [
                        ("q", "*:*"),
                        ("fq", "{}:[{} TO {}+1MONTH}}".format(time_field, month, month)),
                        ("rows", 10000),
                        ("start", start),
                        ("wt", "csv"),
                        ("fl", "*"),
                        ("csv.mv.separator", ","),
                        ("sort", "uid asc" if index == "statistics" else "id asc"),
                    ]
                )
                name = "{}_export_{}{}{}.csv".format(
                    index, month[:7], suffix, "_{:04d}".format(start // 10000) if count > 10000 else ""
                )
                data = http_get(base + "/select?" + params, timeout=600, binary=True)
                path = os.path.join(out_dir, name)
                with open(path, "wb") as fh:
                    fh.write(data)
                written[core].append(path)
        print("  {}: exported".format(core))
    return written


def export_statistics_cli(disc, d, cores, out_dir, old_cmd):
    """solr-export-statistics of the old instance into [dspace]/solr-export, collected into out_dir."""
    export_dir = os.path.join(d["dspace_dir"], "solr-export")
    for core in cores:  # one run per core: the CLI uses only the last -i
        cmd = list(old_cmd) + ["solr-export-statistics", "-f", "-i", core]
        print("  $ " + " ".join(shlex.quote(c) for c in cmd))
        proc = run(cmd, check=False, capture=False)
        if proc.returncode != 0:
            raise AdoptError(
                "solr-export-statistics -i {} failed (exit {}); use --stats-export http to read Solr directly".format(
                    core, proc.returncode
                )
            )
    src = disc.hp(export_dir)
    written = {}
    for core in cores:
        written[core] = []
        index = core.split("-")[0]
        suffix = "" if core == index else "_" + core.split("-", 1)[1]
        for f in sorted(glob.glob(os.path.join(src, core + "_export_*.csv"))):
            rest = os.path.basename(f)[len(core + "_export_") : -4]
            name = "{}_export_{}{}.csv".format(index, rest, suffix)
            shutil.copyfile(f, os.path.join(out_dir, name))
            written[core].append(os.path.join(out_dir, name))
    print("  {} files from {}".format(sum(len(v) for v in written.values()), export_dir))
    return written


def csv_rows(path, key=None):
    """Rows of an exported CSV file (values may span lines), and the values of column `key` if given."""
    csv.field_size_limit(1 << 30)
    rows, keys = 0, []
    with open(path, newline="", encoding="utf-8") as fh:
        reader = csv.reader(fh)
        header = next(reader, None)
        if header is None:
            return 0, keys
        i = header.index(key) if key and key in header else None
        for row in reader:
            rows += 1
            if i is not None and i < len(row):
                keys.append(row[i])
    return rows, keys


def summarize_statistics_export(written):
    """Rows per core and the number of distinct usage events (uid) over all statistics cores.

    Yearly shards (statistics-YYYY) of some installations overlap: the same event
    (same uid) is in two cores, and the new single statistics core keeps it once.
    An event keeps its time, so its copies are in files of the same month: the
    distinct events are counted month by month.
    """
    rows = {core: 0 for core in written}
    by_month = {}  # "2024-05" -> [(core, file), ...]
    for core, files in written.items():
        for f in files:
            if core.startswith("statistics"):
                m = re.search(r"_export_(\d{4}-\d{2})", os.path.basename(f))
                by_month.setdefault(m.group(1) if m else "", []).append((core, f))
            else:
                rows[core] += csv_rows(f)[0]
    unique = 0
    for files in by_month.values():
        uids = set()
        for core, f in files:
            n, keys = csv_rows(f, "uid")
            rows[core] += n
            uids.update(keys)
        unique += len(uids)
    return {"rows": rows, "unique_events": unique}


def short_statistics_cores(cores, old_docs, summary):
    """Cores whose export has fewer rows than the core had documents when it was inspected."""
    return [c for c in cores if (old_docs.get(c) or 0) > summary["rows"].get(c, 0)]


def default_old_cmd(disc, d):
    bin_dspace = os.path.join(d["dspace_dir"], "bin", "dspace")
    if disc.root != "/" or not os.path.isfile(bin_dspace):
        return None
    owner = disc.owner_name(d["dspace_dir"])
    if owner and owner != "root" and os.geteuid() == 0:
        return ["sudo", "-u", owner, bin_dspace]
    return [bin_dspace]


def migrate(args, disc, d):
    work = os.path.join(REPO, "adopt", "work")
    os.makedirs(work, exist_ok=True)
    env_path = os.path.join(REPO, ".env")
    if not os.path.exists(env_path):
        raise AdoptError("No .env in {}: run make adopt-propose INSTALL=1 (and make web-configure) first.".format(REPO))
    env = read_env_file(env_path)
    a = d.get("assetstore") or {}
    copy_assetstore = args.copy_assetstore
    if copy_assetstore and "docker-compose.adopt.yml" in env.get("COMPOSE_FILE", ""):
        raise AdoptError(
            "--copy-assetstore copies into the stack's assetstore volume: remove "
            "docker-compose.adopt.yml from COMPOSE_FILE (and ASSETSTORE_DIR) in .env first."
        )
    if not copy_assetstore:
        if "docker-compose.adopt.yml" not in env.get("COMPOSE_FILE", ""):
            raise AdoptError(
                "COMPOSE_FILE in .env does not include docker-compose.adopt.yml (the assetstore bind "
                "mount). Add it, or use --copy-assetstore."
            )
        if os.path.realpath(env.get("ASSETSTORE_DIR", "")) != os.path.realpath(a.get("host_path") or "/nonexistent"):
            raise AdoptError(
                "ASSETSTORE_DIR in .env ({}) is not the old assetstore ({}).".format(
                    env.get("ASSETSTORE_DIR"), a.get("host_path")
                )
            )
    db = d["database"]
    if not db.get("reachable"):
        raise AdoptError("The old database is not reachable: {}".format(db.get("error")))
    solr = d["solr"]
    stats_cores = list(solr.get("statistics_cores") or [])
    if solr.get("authority_docs"):
        stats_cores.append("authority")
    if not solr.get("reachable") and not args.skip_statistics:
        raise AdoptError(
            "The old Solr is not reachable: the statistics cannot be exported. Start it, or use "
            "--skip-statistics (the usage statistics are then lost)."
        )
    old_cmd = shlex.split(args.old_dspace_cmd) if args.old_dspace_cmd else default_old_cmd(disc, d)
    method = args.stats_export or ("cli" if old_cmd else "http")
    if method == "cli" and not old_cmd:
        raise AdoptError("--stats-export cli needs the old [dspace]/bin/dspace (or --old-dspace-cmd)")
    stop_cmds = (
        [shlex.split(c) for c in args.stop_old_cmd]
        if args.stop_old_cmd
        else [shlex.split(s["command"]) for s in d["services"]["stop_commands"]]
    )

    print(render_report(d))
    print()
    print("Migration plan")
    print("--------------")
    steps = [
        "stop the old DSpace services: "
        + ("; ".join(" ".join(c) for c in stop_cmds) or "(none found)")
        + ("" if args.stop_old or args.stop_old_cmd else "  [you do it: the commands are printed, then we wait]"),
        "export usage statistics ({}) from {} via {}".format(
            ", ".join(stats_cores) or "none",
            solr.get("url"),
            "the old CLI (solr-export-statistics)" if method == "cli" else "Solr HTTP",
        )
        if not args.skip_statistics
        else "SKIP statistics (--skip-statistics)",
        "count objects in the old database (for the verification)",
        "pg_dump -Fc of {}:{}/{} into adopt/work/".format(db["host"], db["port"], db["name"]),
        "scripts/import.sh: REPLACE the stack's database with the dump, {}, migrate to DSpace {}, rebuild the "
        "search and OAI indexes, import the statistics".format(
            "copy the assetstore into the volume"
            if copy_assetstore
            else "use the bind-mounted assetstore " + str(a.get("host_path")),
            TARGET_MAJOR,
        ),
        "verify: counts, handles, files, statistics",
    ]
    for i, s in enumerate(steps, 1):
        print("  {}. {}".format(i, s))
    print("\nNothing of the old installation is deleted; its PostgreSQL and Solr stay as they are.")
    if not confirm("Start the migration?", args.yes):
        raise AdoptError("cancelled")

    print("\n==> 1. Stopping the old services")
    if args.stop_old or args.stop_old_cmd:
        for c in stop_cmds:
            print("  $ " + " ".join(shlex.quote(x) for x in c))
            run(c, check=False, capture=False)
    elif stop_cmds:
        print("  Run these now (as root), then confirm:")
        for c in stop_cmds:
            print("    " + " ".join(shlex.quote(x) for x in c))
        if not confirm("Are the old DSpace services stopped?", args.yes):
            raise AdoptError("cancelled")
    if disc.root == "/" and os.path.isdir(disc.proc_dir):
        still = disc.classify_processes(disc.scan_processes())
        busy = still["tomcat"] + still["dspace_jar"] + still["node_ui"]
        if env.get("HANDLE_SERVER_ENABLED") == "1":
            busy += still["handle_server"]  # holds the port the stack's handle server needs
        if busy:
            print("  WARNING: still running: " + "; ".join(p["cmdline"][:100] for p in busy))
            if not confirm("Continue anyway (writes after the dump would be lost)?", args.yes and args.force):
                raise AdoptError("stop the old services first")

    stats_dir = os.path.join(work, "solr-export")
    summary = None
    if not args.skip_statistics and stats_cores:
        print("\n==> 2. Exporting usage statistics ({})".format(method))
        if os.path.isdir(stats_dir):
            shutil.rmtree(stats_dir)  # our own export from a previous run
        os.makedirs(stats_dir)
        old_docs = {c: (solr["cores"].get(c) or {}).get("docs") for c in stats_cores}
        if method == "cli":
            written = export_statistics_cli(disc, d, stats_cores, stats_dir, old_cmd)
        else:
            written = export_statistics_http(solr["url"], stats_cores, stats_dir)
        summary = summarize_statistics_export(written)
        short = short_statistics_cores(stats_cores, old_docs, summary)
        if short and method == "cli":
            # The old CLI can exit 0 and write nothing for a core (e.g. when it cannot
            # write its log file): read those cores from Solr directly instead.
            print(
                "  WARNING: solr-export-statistics exported fewer rows than Solr has for {}; "
                "exporting them over HTTP instead".format(
                    ", ".join("{} ({} of {})".format(c, summary["rows"].get(c, 0), old_docs.get(c)) for c in short)
                )
            )
            for c in short:
                for f in written.pop(c, []):
                    os.remove(f)
            written.update(export_statistics_http(solr["url"], short, stats_dir))
            summary = summarize_statistics_export(written)
            short = short_statistics_cores(stats_cores, old_docs, summary)
        if short:
            raise AdoptError(
                "the statistics export is incomplete: {} (rows exported / documents in Solr). The old "
                "installation is untouched.".format(
                    ", ".join("{} {}/{}".format(c, summary["rows"].get(c, 0), old_docs.get(c)) for c in short)
                )
            )
        stats_rows = sum(n for c, n in summary["rows"].items() if c.startswith("statistics"))
        print(
            "  {} CSV files; rows per core {}; {} distinct usage events{}".format(
                sum(len(v) for v in written.values()),
                summary["rows"],
                summary["unique_events"],
                " ({} are copies of the same event in two yearly cores, kept once)".format(
                    stats_rows - summary["unique_events"]
                )
                if stats_rows > summary["unique_events"]
                else "",
            )
        )
        os.chmod(stats_dir, 0o755)
    else:
        print("\n==> 2. Statistics: skipped")

    print("\n==> 3. Counting objects in the old database")
    old = {
        "statistics_events": summary["unique_events"] if summary else None,
        "counts": db_counts(disc.old_db.scalar),
        "solr": {c: (solr["cores"].get(c) or {}).get("docs") for c in (solr.get("cores") or {})},
        "statistics_docs": solr.get("statistics_docs"),
        "dspace_version": d["version"],
        "time": datetime.datetime.now().isoformat(timespec="seconds"),
        "sample_handles": [
            r[0]
            for r in disc.old_db.query(
                "SELECT handle FROM handle WHERE resource_id IS NOT NULL AND resource_type_id IN (2,3,4) "
                "ORDER BY random() LIMIT 20"
            )
        ],
        "sample_bitstreams": [
            dict(zip(("uuid", "internal_id", "checksum", "size"), r))
            for r in disc.old_db.query(
                "SELECT uuid, internal_id, checksum, size_bytes FROM bitstream WHERE NOT deleted AND store_number = 0 "
                "ORDER BY random() LIMIT 20"
            )
        ],
    }
    for b in old["sample_bitstreams"]:
        path = os.path.join(a.get("host_path") or "/nonexistent", asset_path(b["internal_id"]))
        b["old_md5"] = md5_file(path) if os.path.isfile(path) else None
    old["missing_before"] = a.get("missing_sample") or []
    old["missing_before_count"] = a.get("missing_count")
    with open(os.path.join(work, "old-counts.json"), "w", encoding="utf-8") as fh:
        json.dump(old, fh, indent=2)
    print("  " + json.dumps(old["counts"]))

    print("\n==> 4. Dumping the old database")
    dump = os.path.join(work, "dspace-old-{}.dump".format(datetime.datetime.now().strftime("%Y%m%d-%H%M%S")))
    disc.old_db.dump(dump)
    os.chmod(dump, 0o644)  # read by the db container through stdin only; no secrets beyond the database itself
    print("  {} ({})".format(dump, human_size(os.path.getsize(dump))))

    print("\n==> 5. Importing into the stack (scripts/import.sh)")
    cmd = [os.path.join(REPO, "scripts", "import.sh"), "--db", dump, "--yes"]
    if copy_assetstore:
        cmd += ["--assetstore", a["host_path"]]
    else:
        cmd += ["--skip-assetstore"]
    if not args.skip_statistics and stats_cores and os.listdir(stats_dir):
        cmd += ["--statistics", stats_dir]
    print("  $ " + " ".join(shlex.quote(c) for c in cmd))
    proc = subprocess.run(cmd, cwd=REPO)
    if proc.returncode != 0:
        raise AdoptError(
            "scripts/import.sh failed (exit {}). The old installation is untouched: see the rollback "
            "section of docs/adopt.md.".format(proc.returncode)
        )

    print("\n==> 6. Verifying")
    ok = verify(args, disc, d)
    print_after(d, ok)
    return ok


def print_after(d, ok):
    svc = d.get("services") or {}
    print()
    print("Next steps" if ok else "Verification found problems: see above (rollback: docs/adopt.md#rollback).")
    print(
        "  - Old PostgreSQL and Solr still run (nothing was deleted). Once satisfied, stop them: "
        + "; ".join(svc.get("solr_stop") or ["systemctl stop solr"])
        + "; systemctl stop postgresql "
        "(and disable the old units so they do not start at boot)."
    )
    print("  - Front proxy: see the report (Caddy on 80/443, or the old web server proxying to the stack).")
    if (d.get("handle") or {}).get("server_dir"):
        print(
            "  - Handle server: runs in the stack when HANDLE_SERVER_ENABLED=1 (docker compose ps handle); "
            "test it as in docs/handle-server.md#testing."
        )
    print("  - LDAP/Shibboleth and custom themes need manual work (see the report).")
    print(
        "  - Rollback: docker compose down; start the old services again: "
        + "; ".join(svc.get("start_commands") or ["systemctl start tomcat9"])
    )


# ------------------------------------------------------------------- verify


def verify(args, disc, d):
    work = os.path.join(REPO, "adopt", "work")
    path = os.path.join(work, "old-counts.json")
    if not os.path.exists(path):
        raise AdoptError("adopt/work/old-counts.json is missing: it is written by make adopt (migrate).")
    with open(path, encoding="utf-8") as fh:
        old = json.load(fh)
    results = []

    def check(name, ok, detail):
        results.append({"check": name, "ok": bool(ok), "detail": detail})
        print("  [{}] {:<34} {}".format("OK  " if ok else "FAIL", name, detail))

    new_counts = db_counts(stack_scalar)
    for key in (
        "items_archived",
        "items_withdrawn",
        "items_all",
        "communities",
        "collections",
        "bitstreams",
        "bitstreams_bytes",
        "handles",
        "epersons",
        "groups",
    ):
        o, n = old["counts"].get(key), new_counts.get(key)
        check("count " + key, o == n, "old {} / new {}".format(o, n))
    # statistics first: our own downloads below add new usage events
    new_stats = stack_exec("solr", "curl -fsS 'http://localhost:8983/solr/statistics/select?q=*:*&rows=0&wt=json'")
    try:
        n_stats = json.loads(new_stats.stdout)["response"]["numFound"]
    except (ValueError, KeyError):
        n_stats = None
    # Distinct events of the export (overlapping yearly shards hold some events
    # twice; the new core keeps them once); older old-counts.json: Solr's sum.
    o_stats = old.get("statistics_events")
    if o_stats is None:
        o_stats = old.get("statistics_docs")
    check(
        "statistics documents",
        o_stats is None or n_stats is not None and n_stats >= o_stats,
        "old {} / new {}{}".format(
            o_stats,
            n_stats,
            " (old cores held {} documents, copies of an event counted once)".format(old["statistics_docs"])
            if old.get("statistics_events") is not None and old.get("statistics_docs") not in (None, o_stats)
            else "",
        ),
    )
    if (old.get("solr") or {}).get("authority"):
        r = stack_exec("solr", "curl -fsS 'http://localhost:8983/solr/authority/select?q=*:*&rows=0&wt=json'")
        try:
            n_auth = json.loads(r.stdout)["response"]["numFound"]
        except (ValueError, KeyError):
            n_auth = None
        check(
            "authority documents",
            n_auth == old["solr"]["authority"],
            "old {} / new {}".format(old["solr"]["authority"], n_auth),
        )
    r = stack_exec(
        "solr", "curl -fsS 'http://localhost:8983/solr/search/select?q=search.resourcetype:Item&rows=0&wt=json'"
    )
    try:
        n_search = json.loads(r.stdout)["response"]["numFound"]
    except (ValueError, KeyError):
        n_search = None
    expected = (old["counts"].get("items_all") or 0) - (old["counts"].get("workspace_items") or 0)
    check(
        "search index items",
        n_search is not None and n_search >= (old["counts"].get("items_archived") or 0),
        "{} indexed (archived {}, all non-workspace ~{})".format(
            n_search, old["counts"].get("items_archived"), expected
        ),
    )

    handles = old.get("sample_handles") or []
    bad = []
    for h in handles:
        r = stack_exec(
            "backend",
            "curl -s -o /dev/null -w '%{{http_code}} %{{redirect_url}}' "
            "'http://localhost:8080/server/api/pid/find?id={}'".format(h),
        )
        code = (r.stdout or "").split(" ")[0]
        if code not in ("302", "301", "200"):
            bad.append("{} -> {}".format(h, code))
    check(
        "handles resolve (sample)",
        not bad,
        "{}/{} OK{}".format(len(handles) - len(bad), len(handles), ("; " + ", ".join(bad[:5])) if bad else ""),
    )
    env = read_env_file(os.path.join(REPO, ".env"))
    if env.get("HANDLE_SERVER_ENABLED") == "1":
        # The stack's handle server (docs/handle-server.md): its HTTP interface,
        # through the DSpace plugin and the new database.
        port = env.get("HANDLE_HTTP_PORT") or "8000"
        run(compose_cmd() + ["up", "-d", "--wait", "handle"], cwd=REPO, check=False)  # it starts after the backend
        bad = []
        for h in handles:
            r = stack_exec(
                "handle",
                "curl -fsS 'http://localhost:{}/api/handles/{}' | grep -q '\"responseCode\":1'".format(port, h),
            )
            if r.returncode != 0:
                bad.append(h)
        check(
            "handle server resolves (sample)",
            handles and not bad,
            "{}/{} OK{}".format(len(handles) - len(bad), len(handles), ("; " + ", ".join(bad[:5])) if bad else ""),
        )

    files = old.get("sample_bitstreams") or []
    bad, before = [], []
    for b in files:
        r = stack_exec("backend", "md5sum '/dspace/assetstore/{}'".format(asset_path(b["internal_id"])))
        got = (r.stdout or "").split(" ")[0] if r.returncode == 0 else None
        if got is not None and got == b["checksum"]:
            continue
        if "old_md5" in b and got == b["old_md5"]:  # the same as in the old assetstore
            before.append("{} ({} already)".format(b["uuid"], "missing" if got is None else "checksum differed"))
            continue
        bad.append("{} ({})".format(b["uuid"], "missing" if got is None else "checksum differs"))
    check(
        "assetstore files (sample, md5)",
        not bad,
        "{}/{} same as before{}{}".format(
            len(files) - len(bad),
            len(files),
            ("; " + ", ".join(bad[:5])) if bad else "",
            "; broken in the old assetstore too: " + ", ".join(before[:5]) if before else "",
        ),
    )
    missing_before = set(old.get("missing_before") or [])

    public = stack_sql(
        "SELECT b.uuid, b.checksum, b.internal_id FROM bitstream b "
        "JOIN bundle2bitstream bb ON bb.bitstream_id = b.uuid JOIN item2bundle ib ON ib.bundle_id = bb.bundle_id "
        "JOIN item i ON i.uuid = ib.item_id JOIN resourcepolicy rp ON rp.dspace_object = b.uuid "
        "JOIN epersongroup g ON g.uuid = rp.epersongroup_id "
        "WHERE NOT b.deleted AND i.in_archive AND NOT i.withdrawn AND rp.action_id = 0 AND g.name = 'Anonymous' "
        "AND (rp.start_date IS NULL OR rp.start_date <= now()) ORDER BY random() LIMIT 10"
    )
    bad, skipped = [], 0
    for uuid, checksum, iid in public:
        if iid in missing_before:
            skipped += 1  # the file was missing in the old assetstore already
            continue
        r = stack_exec(
            "backend", "curl -fsS 'http://localhost:8080/server/api/core/bitstreams/{}/content' | md5sum".format(uuid)
        )
        got = (r.stdout or "").split(" ")[0]
        if got != checksum:
            bad.append(uuid)
    tried = len(public) - skipped
    check(
        "public downloads via REST (sample)",
        tried and not bad,
        "{}/{} OK{}{}".format(
            tried - len(bad),
            tried,
            ("; " + ", ".join(bad[:5])) if bad else "",
            "; {} skipped (file missing in the old assetstore)".format(skipped) if skipped else "",
        ),
    )

    with open(os.path.join(work, "verify.json"), "w", encoding="utf-8") as fh:
        json.dump(
            {
                "time": datetime.datetime.now().isoformat(timespec="seconds"),
                "results": results,
                "new_counts": new_counts,
                "statistics_new": n_stats,
            },
            fh,
            indent=2,
        )
    ok = all(r["ok"] for r in results)
    print("  {} of {} checks passed (adopt/work/verify.json)".format(sum(r["ok"] for r in results), len(results)))
    return ok


# --------------------------------------------------------------------- main


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command")
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--root", help="file tree of the old server (default /; env ADOPT_ROOT)")
    common.add_argument("--proc", help="proc directory for process discovery (default <root>/proc)")
    common.add_argument("--dspace-dir", help="[dspace] directory as the old server sees it (env ADOPT_DSPACE_DIR)")
    common.add_argument("--ui-dir", help="Angular UI directory (env ADOPT_UI_DIR)")
    common.add_argument("--offline", action="store_true", help="do not download upstream DSpace config to compare")
    p = sub.add_parser("report", parents=[common], help="read-only discovery and report")
    p.add_argument("--json", help="also write the machine-readable result here (default adopt/discovery.json)")
    p = sub.add_parser("propose", parents=[common], help=".env and site/ proposal in adopt/proposal/")
    p.add_argument("--out", help="staging directory (default adopt/proposal)")
    p.add_argument("--install", action="store_true", help="copy .env and site/ into place if they do not exist")
    p = sub.add_parser("migrate", parents=[common], help="stop, dump, export, import, verify")
    p.add_argument("--yes", action="store_true", help="do not ask")
    p.add_argument("--force", action="store_true", help="with --yes: continue even if old services still run")
    p.add_argument("--stop-old", action="store_true", help="run the stop commands of the report (systemctl ...)")
    p.add_argument(
        "--stop-old-cmd", action="append", default=[], help="own stop command (repeatable; implies running it)"
    )
    p.add_argument(
        "--copy-assetstore",
        action="store_true",
        help="copy the assetstore into the Docker volume instead of the bind mount",
    )
    p.add_argument(
        "--stats-export",
        choices=("cli", "http"),
        help="cli: old [dspace]/bin/dspace solr-export-statistics "
        "(default when present); http: read the old Solr directly",
    )
    p.add_argument(
        "--old-dspace-cmd", help="command that runs the old DSpace CLI (default: [dspace]/bin/dspace as its owner)"
    )
    p.add_argument("--skip-statistics", action="store_true", help="do not migrate usage statistics")
    sub.add_parser("verify", parents=[common], help="compare old (adopt/work/old-counts.json) and new")
    args = parser.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):  # Python 3.7+: keep our lines in order with the tools' output
        sys.stdout.reconfigure(line_buffering=True)
    if not args.command:
        parser.print_help()
        return 2
    try:
        if args.command == "verify":
            return 0 if verify(args, None, None) else 1
        disc = Discovery(args)
        d = disc.run()
        work = os.path.join(REPO, "adopt")
        os.makedirs(work, exist_ok=True)
        if args.command == "report":
            out = args.json or os.path.join(work, "discovery.json")
            with open(out, "w", encoding="utf-8") as fh:
                json.dump(d, fh, indent=2, default=str)
            os.chmod(out, 0o600)
            print(render_report(d))
            print("\nMachine-readable: {}".format(out))
            return 0
        if args.command == "propose":
            propose(args, disc, d)
            return 0
        if args.command == "migrate":
            return 0 if migrate(args, disc, d) else 1
    except AdoptError as exc:
        eprint("adopt: " + str(exc))
        return 2
    except KeyboardInterrupt:
        eprint("adopt: interrupted")
        return 130
    return 2


if __name__ == "__main__":
    sys.exit(main())
