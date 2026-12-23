"""Local web configurator (docker run ... IMAGE, make web-configure): .env settings, site/ content, summary.

One user, one session: the server runs for the duration of an editing session,
in a container whose port is published on 127.0.0.1 of the host only. Access
needs the random token from the printed URL (exchanged for an HttpOnly cookie on
the first visit); every POST carries a CSRF token; the Host header must be
127.0.0.1/localhost/[::1] (no DNS rebinding), on the published port when it is
known (PUBLIC_PORT). Changes are written to the files at once; nothing is
applied to running containers: "Finish" (or Ctrl-C / docker stop) writes
.configure-apply / .configure-restart, closes the configuration snapshot taken
at the start, and shows (and prints) the docker compose commands that apply the
changes; make web-configure asks whether to run them.

Without a .env the only page is /init, which creates it like make init
(core.bootstrap); the editing session starts after that.

Pages: a start page with the essentials (and what is still missing), one page
per topic group (core.groups) with its commonly changed settings first and the
rest on demand, a global search, the page of one setting, and the summary.
The UI is Polish by default; other languages on request or by Accept-Language (dspace_configurator.i18n).
"""

import contextlib
import hashlib
import hmac
import logging
import os
import secrets
import time
from dataclasses import dataclass
from dataclasses import field as dc_field
from pathlib import Path
from urllib.parse import urlencode, urlsplit

import jinja2
from starlette.applications import Starlette
from starlette.background import BackgroundTask
from starlette.datastructures import FormData, UploadFile
from starlette.exceptions import HTTPException
from starlette.middleware import Middleware
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import HTMLResponse, PlainTextResponse, RedirectResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from .. import container, i18n
from ..core.bootstrap import BootstrapError, example_sources, host_is_arm64, init_project
from ..core.catalog import Catalog
from ..core.essentials import OK, TODO, checklist
from ..core.groups import ADVANCED, GROUPS, GROUPS_BY_ID, Featured, Index, is_secret, source
from ..core.history import PG_AUTOTUNE, PG_LOCAL, SITE, History, HistoryError, Summary
from ..core.model import SCOPES, STACK, Setting
from ..core.pgconf import LOCAL_FILE, PgLocal, parameters
from ..core.site import CONTENT_TYPES, IMAGE, SLOTS, SLOTS_BY_ID, SiteDir, SiteError, Slot, site_root
from ..core.workspace import APPLY_FILE, BACKUP_FILE, CHANGED, DEFAULT, RESTART_FILE, Workspace

log = logging.getLogger("dspace_configurator.web")

HERE = Path(__file__).parent
ALLOWED_HOSTS = {"127.0.0.1", "localhost", "[::1]"}
MAX_BODY = 12 * 1024 * 1024  # largest slot (banner, 8 MiB) plus form overhead
PAGE_SIZE = 40
SEARCH_PER_GROUP = 8
FILTERS = ("all", "set", "changed")
LANG_COOKIE = "dspace_configurator_lang"
SITE_GROUPS = (
    ("branding", ("logo", "favicon-svg", "favicon-png", "favicon-ico", "banner")),
    ("texts", ("licence", "licence-lang", "privacy", "end-user-agreement")),
    ("look", ("css", "i18n", "ui-config")),
)
# The start page: sections of essential settings (labels come from the groups' featured settings).
ESSENTIALS = (
    ("repo", (("backend", "dspace.name"), (STACK, "DSPACE_PUBLIC_URL"))),
    ("frontend", ((STACK, "FRONTEND"),)),
    ("admin", ((STACK, "ADMIN_EMAIL"), ("backend", "mail.admin"))),
    (
        "mail",
        (
            ("backend", "mail.server"),
            ("backend", "mail.server.port"),
            ("backend", "mail.extraproperties"),
            ("backend", "mail.server.username"),
            ("backend", "mail.server.password"),
            ("backend", "mail.from.address"),
        ),
    ),
    ("languages", ((STACK, "UI_LANGUAGES"), (STACK, "UI_DEFAULT_LANGUAGE"))),
    ("identifiers", (("backend", "handle.prefix"),)),
)
# Checklist item -> the field (or section) it points to on the start page.
CHECK_ANCHORS = {
    "name": "backend-dspace.name",
    "url": "stack-DSPACE_PUBLIC_URL",
    "secrets": "secrets",
    "admin": "stack-ADMIN_EMAIL",
    "mail-admin": "backend-mail.admin",
    "mail": "backend-mail.server",
    "mail-from": "backend-mail.from.address",
    "languages": "stack-UI_LANGUAGES",
    "handle": "backend-handle.prefix",
    "logo": "branding",
    "favicon": "branding",
    "texts": "texts",
}


class Access:
    """Who may use the server: the token from the URL, the cookie it is exchanged for, the CSRF token,
    and the port the browser must use (None: any; the host port is unknown inside a container)."""

    def __init__(self, token: str, public_port: int | None = None):
        self.token = token
        self.cookie_name = "dspace_configurator_" + hashlib.sha256(token.encode()).hexdigest()[:10]
        self.cookie_value = secrets.token_urlsafe(32)
        self.csrf = secrets.token_urlsafe(32)
        self.public_port = public_port

    def host_allowed(self, host: str) -> bool:
        """host: a Host header or an Origin's netloc."""
        name, port = _split_host(host)
        if name not in ALLOWED_HOSTS:
            return False
        if self.public_port is None:
            return True
        return (port or 80) == self.public_port


class Session:
    """The state of one editing session (one browser user).

    history_tool: take a configuration snapshot now, as made by this tool ("web"),
    and finish it in finish() (None: no snapshot, e.g. in tests or make's own)."""

    def __init__(
        self,
        project: Path,
        catalog: Catalog | None,
        token: str,
        site_dir: Path | None = None,
        access: Access | None = None,
        history_tool: str | None = None,
    ):
        self.project = Path(project)
        self.catalog = catalog
        self.workspace = Workspace(self.project, catalog)
        self.index = Index(self.workspace.settings)
        self.initial = dict(self.workspace.env.values())  # .env as it was when the session started
        self.access = access or Access(token)
        self.token = self.access.token
        self.cookie_name = self.access.cookie_name
        self.cookie_value = self.access.cookie_value
        self.csrf = self.access.csrf
        self.started = time.strftime("%Y%m%d-%H%M%S")
        root = site_dir or site_root(self.project, self.workspace.env.get("SITE_DIR"))
        self.site = SiteDir(
            root,
            backup_dir=self.project / ".configure-backup" / self.started / "site",
            example_dir=self.project / "site.example",
        )
        self.pg = PgLocal(self.project)
        self.history = History(self.project, root)
        self.snapshot = self.history.snapshot(history_tool) if history_tool else None
        self.kept_snapshot = None  # after finish(): the snapshot, if this session changed something
        self.flashes: list[tuple[str, str]] = []
        self.finished = False
        self.result: tuple[list[str], list[str]] = ([], [])  # after finish(): (recreate, restart)
        self.stop = None  # set by the server runner: ends the process

    # --- languages ---------------------------------------------------------------

    @property
    def known_languages(self) -> list[str]:
        return [lang["code"] for lang in (self.catalog.languages if self.catalog else [])]

    @property
    def language_labels(self) -> dict[str, str]:
        return {lang["code"]: lang["label"] for lang in (self.catalog.languages if self.catalog else [])}

    @property
    def ui_languages(self) -> list[str]:
        raw = self.workspace.env.get("UI_LANGUAGES") or ""
        langs = [code.strip() for code in raw.split(",") if code.strip()]
        return langs or ["en"]

    # --- results -----------------------------------------------------------------

    def flash(self, kind: str, message: str) -> None:
        self.flashes.append((kind, message))

    def pending(self) -> tuple[list[str], list[str]]:
        """(services to recreate, services to restart only) for the changes so far."""
        ws = self.workspace
        recreate = set(ws.services_to_recreate()) | ({"db"} if self.pg.changed else set())
        restart = set(self.site.services_to_restart()) - recreate
        order = ws.compose.default_services
        return [s for s in order if s in recreate], [s for s in order if s in restart]

    def finish(self) -> tuple[list[str], list[str]]:
        """End of the session (Finish, Ctrl-C, docker stop): the apply files, the snapshot. Once."""
        if self.finished:
            return self.result
        recreate, restart = self.pending()
        self.workspace.write_apply_file(recreate=recreate, restart=restart)
        self.finished = True
        self.result = (recreate, restart)
        if self.snapshot is not None:
            snapshot, self.snapshot = self.snapshot, None
            self.kept_snapshot = self.history.finish(snapshot)
        return self.result


# --- middleware --------------------------------------------------------------------


def _split_host(host: str) -> tuple[str, int | None]:
    """("127.0.0.1", 8765) from "127.0.0.1:8765"; ("[::1]", None) from "[::1]"; port -1 if not a number."""
    host = host.strip().lower()
    if host.startswith("["):
        name, _, rest = host.partition("]")
        name, port = name + "]", rest[1:] if rest.startswith(":") else ""
    elif ":" in host:
        name, port = host.rsplit(":", 1)
    else:
        name, port = host, ""
    if not port:
        return name, None
    return name, int(port) if port.isdigit() else -1


def _hostname(host: str) -> str:
    return _split_host(host)[0]


INIT_PATHS = ("/init",)


class Guard(BaseHTTPMiddleware):
    """Host check, token -> cookie exchange, cookie check, POST origin and size checks;
    without a .env (no session yet) every page leads to /init."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        access: Access = request.app.state.access
        session: Session | None = request.app.state.session
        lang = pick_language(request)
        if not access.host_allowed(request.headers.get("host", "")):
            return PlainTextResponse(i18n.text(lang, "guard.host"), 403)
        token = request.query_params.get("token")
        if token is not None:
            if not hmac.compare_digest(token.encode(), access.token.encode()):
                return _forbidden(lang, i18n.text(lang, "guard.bad_token"))
            params = [(k, v) for k, v in request.query_params.multi_items() if k != "token"]
            target = request.url.path + ("?" + urlencode(params) if params else "")
            response = RedirectResponse(target, 303)
            response.set_cookie(access.cookie_name, access.cookie_value, httponly=True, samesite="strict", path="/")
            return _secure(response)
        cookie = request.cookies.get(access.cookie_name, "")
        if not hmac.compare_digest(cookie.encode(), access.cookie_value.encode()):
            return _forbidden(lang, i18n.text(lang, "guard.no_cookie"))
        if request.method not in ("GET", "HEAD"):
            if request.headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none"):
                return PlainTextResponse(i18n.text(lang, "guard.cross_site"), 403)
            # "null": an origin the browser hides (privacy settings); the CSRF token still applies.
            origin = request.headers.get("origin")
            if origin and origin != "null" and not access.host_allowed(urlsplit(origin).netloc):
                return PlainTextResponse(i18n.text(lang, "guard.cross_site"), 403)
            length = request.headers.get("content-length")
            if length is None or not length.isdigit():
                return PlainTextResponse(i18n.text(lang, "guard.length_required"), 411)
            if int(length) > MAX_BODY:
                return PlainTextResponse(i18n.text(lang, "guard.too_large", mib=MAX_BODY // 1024 // 1024), 413)
        static = request.url.path.startswith("/static/")
        if session is None and request.url.path not in INIT_PATHS and not static:
            return _secure(RedirectResponse("/init", 303))
        if session is not None and request.url.path in INIT_PATHS:
            return _secure(RedirectResponse("/start", 303))
        return _secure(await call_next(request))


def _forbidden(lang: str, message: str) -> Response:
    title = i18n.text(lang, "guard.forbidden")
    body = f'<!doctype html><html lang="{lang}"><title>{title}</title><p>{message}</p>'
    return _secure(HTMLResponse(body, 403))


def _secure(response: Response) -> Response:
    headers = response.headers
    headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; "
        "form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    )
    headers["X-Frame-Options"] = "DENY"
    headers["X-Content-Type-Options"] = "nosniff"
    # The token is stripped from the URL at once; same-origin keeps Origin on form posts.
    headers["Referrer-Policy"] = "same-origin"
    headers.setdefault("Cache-Control", "no-store")
    return response


def _asked_language(request: Request) -> str | None:
    """The language of ?lang= if there is a file for it (zh-hans, fr-CA work too)."""
    wanted = request.query_params.get("lang")
    return i18n.match(wanted) if wanted else None


def pick_language(request: Request) -> str:
    """?lang= (remembered in a cookie), then the cookie, then Accept-Language; Polish by default."""
    asked = _asked_language(request)
    if asked:
        return asked
    cookie = request.cookies.get(LANG_COOKIE)
    if cookie in i18n.CATALOGS:
        return cookie
    return i18n.negotiate(request.headers.get("accept-language", "")) or i18n.DEFAULT


# --- field views ----------------------------------------------------------------------


@dataclass
class FieldView:
    """One setting as a form field: label, widget, value, default, status."""

    s: Setting
    label: str
    help: str
    name: str  # form field name
    widget: str  # toggle, tristate, select, number, text, textarea, password, email, url, languages, default-language, readonly
    value: str
    current: str | None
    status: str
    secret: bool
    featured: bool
    unit: str = ""
    choices: list[tuple[str, str]] = dc_field(default_factory=list)
    error: str = ""

    @property
    def anchor(self) -> str:
        return f"{self.s.scope}-{self.s.key}"

    @property
    def id(self) -> str:
        return "f-" + "".join(c if c.isalnum() or c in "-_" else "_" for c in self.anchor)

    @property
    def detail_url(self) -> str:
        return "/settings/edit?" + urlencode({"scope": self.s.scope, "key": self.s.key})


def unset_value(s: Setting) -> str:
    """The value a setting has when it is not in .env, as a form shows it."""
    return "" if s.example or s.default is None else s.default


def _same(s: Setting, value: str, current: str | None) -> bool:
    """True if a submitted value is what the form showed: nothing to write."""
    if current is None:
        shown = "" if s.key == "UI_LANGUAGES" and s.scope == STACK else unset_value(s)
    else:
        shown = current
    if s.type == "boolean":
        return value.lower() == shown.lower()
    return value == shown


def _widget(s: Setting, f: Featured | None, value: str) -> str:
    if not s.settable:
        return "readonly"
    if f is not None and f.widget:
        return f.widget
    if f is not None and f.choices:
        return "select"
    if s.type == "boolean":
        real_default = not s.example and (s.default or "").lower() in ("true", "false")
        return "toggle" if real_default and value.lower() in ("true", "false") else "tristate"
    if is_secret(s):
        return "password"
    if "${" in value or "\n" in value or len(value) > 90:
        return "textarea" if ("\n" in value or len(value) > 90) else "text"
    return {"integer": "number", "number": "number", "fraction": "number", "url": "url", "email": "email"}.get(
        s.type, "text"
    )


def field_view(
    session: Session, t: i18n.Translator, s: Setting, posted: str | None = None, error: str = "", name: str = ""
) -> FieldView:
    ws = session.workspace
    f = session.index.featured_of.get((s.scope, s.key))
    current = ws.current(s)
    value = posted if posted is not None else (current if current is not None else unset_value(s))
    widget = _widget(s, f, value)
    if widget == "languages" and posted is None:
        value = current or ""  # not set: every language, nothing ticked
    choices: list[tuple[str, str]] = []
    if widget == "select" and f is not None:
        choices = [(c, t.choice_label(f, c)) for c in f.choices]
        if value not in [c[0] for c in choices]:
            label = t("field.not_set") if value == "" else t("field.other_value", value=value)
            choices.insert(0, (value, label))
    elif widget == "tristate":
        choices = [("", t("field.dspace_default")), ("true", t("field.yes")), ("false", t("field.no"))]
        if value.lower() not in ("", "true", "false"):
            choices.append((value, t("field.other_value", value=value)))
    return FieldView(
        s=s,
        label=t.featured_label(f) if f else s.key,
        help=t.featured_help(f) if f else "",
        name=name or f"v:{s.scope}:{s.key}",
        widget=widget,
        value=value.lower() if widget in ("toggle", "tristate") and value.lower() in ("true", "false") else value,
        current=current,
        status=ws.status(s),
        secret=is_secret(s),
        featured=f is not None,
        unit=f.unit if f else "",
        choices=choices,
        error=error,
    )


@dataclass
class Row:
    """One setting in a list (group "all settings", search results)."""

    s: Setting
    label: str
    current: str | None
    status: str
    secret: bool
    group: str

    @property
    def detail_url(self) -> str:
        return "/settings/edit?" + urlencode({"scope": self.s.scope, "key": self.s.key})


def rows(session: Session, t: i18n.Translator, settings: list[Setting]) -> list[Row]:
    ws, index = session.workspace, session.index
    result = []
    for s in settings:
        f = index.featured_of.get((s.scope, s.key))
        result.append(
            Row(s, t.featured_label(f) if f else "", ws.current(s), ws.status(s), is_secret(s), index.group(s).id)
        )
    return result


# --- helpers -------------------------------------------------------------------------

templates = jinja2.Environment(
    loader=jinja2.FileSystemLoader(HERE / "templates"), autoescape=True, undefined=jinja2.StrictUndefined
)


def render(request: Request, template: str, status: int = 200, **context) -> HTMLResponse:
    session: Session = request.app.state.session
    lang = pick_language(request)
    t = i18n.Translator(lang)
    flashes, session.flashes = session.flashes, []
    recreate, restart = session.pending()
    ws, index = session.workspace, session.index
    changed_by_group = {g.id: 0 for g in GROUPS}
    for s in index.entries:
        if ws.status(s) == CHANGED:
            changed_by_group[index.group(s).id] += 1
    todo = sum(1 for item in checklist(ws, session.site, session.ui_languages) if item.status == TODO)
    keep = [(k, v) for k, v in request.query_params.multi_items() if k not in ("lang", "token")]
    html = templates.get_template(template).render(
        request=request,
        session=session,
        csrf=session.csrf,
        flashes=flashes,
        pending_recreate=recreate,
        pending_restart=restart,
        catalog=session.catalog,
        t=t,
        lang=lang,
        languages=[(code, i18n.NAMES[code]) for code in i18n.LANGUAGES],
        lang_keep=keep,
        groups=GROUPS,
        changed_by_group=changed_by_group,
        todo_count=todo,
        **context,
    )
    response = HTMLResponse(html, status)
    if _asked_language(request):
        response.set_cookie(LANG_COOKIE, lang, samesite="strict", path="/", max_age=365 * 86400)
    return response


async def read_form(request: Request, max_fields: int = 20) -> FormData:
    form = await request.form(max_files=1, max_fields=max_fields, max_part_size=3 * 1024 * 1024)
    token = form.get("csrf")
    if not isinstance(token, str) or not hmac.compare_digest(token.encode(), request.app.state.session.csrf.encode()):
        lang = pick_language(request)
        raise HTTPException(403, i18n.text(lang, "error.csrf"))
    return form


def field(form: FormData, name: str, default: str = "") -> str:
    value = form.get(name, default)
    return value if isinstance(value, str) else default


def find_setting(session: Session, scope: str, key: str) -> Setting:
    if scope not in SCOPES:
        raise HTTPException(404, "Unknown scope")
    for setting in session.workspace.settings[scope]:
        if setting.key == key:
            return setting
    raise HTTPException(404, f"Unknown setting {key}")


def safe_back(value: str, default: str) -> str:
    """Only local paths of this app (no open redirect)."""
    if value.startswith("/") and not value.startswith("//") and "\\" not in value:
        return value
    return default


def redirect(url: str) -> RedirectResponse:
    return RedirectResponse(url, 303)


def _group_or_404(gid: str):
    group = GROUPS_BY_ID.get(gid)
    if group is None:
        raise HTTPException(404, "Unknown group")
    return group


def _services_text(t: i18n.Translator, services: list[str]) -> str:
    return ", ".join(services) if services else t("services.none")


# --- saving several settings at once --------------------------------------------------------


def _ordered_languages(session: Session, ticked: list[str]) -> list[str]:
    """Ticked languages: those already in UI_LANGUAGES keep their order, new ones follow."""
    raw = session.workspace.env.get("UI_LANGUAGES") or ""
    before = [code.strip() for code in raw.split(",") if code.strip()]
    known = session.known_languages or sorted(set(ticked))
    return [c for c in before if c in ticked] + [c for c in known if c in ticked and c not in before]


def apply_form(
    session: Session, t: i18n.Translator, form: FormData
) -> tuple[list[Setting], dict[str, str], dict[str, str]]:
    """Write the changed fields of a settings form to .env.

    Returns (settings saved, errors by field name, posted values by field name).
    A field equal to what the form showed (the current value, or the default
    when unset) is not written, so the defaults stay out of .env.
    """
    ws = session.workspace
    changed: list[Setting] = []
    errors: dict[str, str] = {}
    posted: dict[str, str] = {}
    reset = field(form, "reset")
    values: dict[str, str] = {}
    for name in form:
        if name.startswith("v:"):
            items = [v for v in form.getlist(name) if isinstance(v, str)]
            if items:
                values[name] = items[-1].replace("\r\n", "\n")  # toggles: hidden "false", then the checkbox
    if field(form, "langs-present") == "1":
        langs = [v for v in form.getlist("langs") if isinstance(v, str)]
        values[f"v:{STACK}:UI_LANGUAGES"] = ",".join(_ordered_languages(session, langs))
    for name, value in values.items():
        scope, _, key = name[2:].partition(":")
        setting = find_setting(session, scope, key)
        if f"{scope}:{key}" == reset:
            continue
        current = ws.current(setting)
        if _same(setting, value, current):
            continue
        if setting.key == "UI_LANGUAGES" and value == "" and current is not None:
            error = ws.unset(setting)  # nothing ticked: every language
        else:
            error = ws.set(setting, value)
        if error:
            errors[name] = i18n.core_message(t.lang, error)
            posted[name] = value
        else:
            changed.append(setting)
    if reset:
        scope, _, key = reset.partition(":")
        setting = find_setting(session, scope, key)
        error = ws.unset(setting)
        if error:
            errors[f"v:{scope}:{key}"] = i18n.core_message(t.lang, error)
        else:
            changed.append(setting)
    return changed, errors, posted


def _save(session: Session, t: i18n.Translator, settings: list[Setting]) -> None:
    ws = session.workspace
    # .env.bak: the file as it was before this session (first save only).
    saved = ws.save(backup=not ws.saved_changes)
    if not saved:
        session.flash("info", t("flash.unchanged"))
        return
    names = []
    for s in settings:
        f = session.index.featured_of.get((s.scope, s.key))
        if s.env in saved:
            names.append(t.featured_label(f) if f else s.key)
    services = ws.services_to_recreate(saved)
    session.flash("ok", t("flash.saved", names=", ".join(names), services=_services_text(t, services)))


# --- start page (essentials) ------------------------------------------------------------------


def plain_on_arm64(ws: Workspace) -> bool:
    """FRONTEND=plain on an arm64 host: dspace-plain has no arm64 image (docs/frontend.md)."""
    return host_is_arm64() and ws.env.get("FRONTEND") == "plain"


async def index(request: Request) -> Response:
    return redirect("/start")


async def start_page(request: Request) -> Response:
    return start_view(request)


def start_view(
    request: Request, errors: dict[str, str] | None = None, posted: dict[str, str] | None = None, status: int = 200
) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    errors, posted = errors or {}, posted or {}
    sections = []
    for section_id, keys in ESSENTIALS:
        fields = []
        for scope, key in keys:
            s = session.index.get(scope, key)
            if s is None:
                continue
            name = f"v:{s.scope}:{s.key}"
            fields.append(field_view(session, t, s, posted.get(name), errors.get(name, "")))
        if fields:
            sections.append((section_id, fields))
    items = checklist(session.workspace, session.site, session.ui_languages)
    done = sum(1 for item in items if item.status == OK)
    return render(
        request,
        "start.html",
        status=status,
        nav="start",
        sections=sections,
        frontend_warning=t("frontend.arm64") if plain_on_arm64(session.workspace) else "",
        items=items,
        done=done,
        anchors=CHECK_ANCHORS,
        OK=OK,
        TODO=TODO,
        **_site_context(session),
    )


# --- groups -----------------------------------------------------------------------------------


def _page(request: Request, total: int) -> tuple[int, int]:
    try:
        page = max(1, int(request.query_params.get("page", "1")))
    except ValueError:
        page = 1
    pages = max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE)
    return min(page, pages), pages


async def group_page(request: Request) -> Response:
    return group_view(request, request.path_params["gid"])


def group_view(
    request: Request,
    gid: str,
    errors: dict[str, str] | None = None,
    posted: dict[str, str] | None = None,
    status: int = 200,
    pg_content: str | None = None,
    pg_errors: list[str] | None = None,
) -> Response:
    session: Session = request.app.state.session
    group = _group_or_404(gid)
    t = i18n.Translator(pick_language(request))
    ws, index = session.workspace, session.index
    errors, posted = errors or {}, posted or {}
    featured = []
    for f, s in index.featured(gid):
        name = f"v:{s.scope}:{s.key}"
        featured.append(field_view(session, t, s, posted.get(name), errors.get(name, "")))

    q = request.query_params.get("q", "").strip()
    mode = request.query_params.get("filter", "all")
    mode = mode if mode in FILTERS else "all"
    sub = request.query_params.get("sub", "")
    show_all = request.query_params.get("all") == "1" or bool(q) or mode != "all" or bool(sub)
    everything = index.by_group[gid]
    sources = index.sources(gid)
    listed: list[Setting] = []
    if show_all and (gid != ADVANCED or sub or q or mode != "all"):
        listed = index.search(q, gid)
        if sub:
            listed = [s for s in listed if source(s) == sub]
        if mode == "set":
            listed = [s for s in listed if ws.current(s) is not None]
        elif mode == "changed":
            listed = [s for s in listed if ws.status(s) == CHANGED]
    page, pages = _page(request, len(listed))
    shown = rows(session, t, listed[(page - 1) * PAGE_SIZE : page * PAGE_SIZE])
    sections: list[tuple[str, list[Row]]] = []
    for row in shown:
        src = source(row.s)
        if not sections or sections[-1][0] != src:
            sections.append((src, []))
        sections[-1][1].append(row)

    def page_url(p: int) -> str:
        params = {"all": "1", "q": q, "filter": mode, "sub": sub, "page": p}
        return (
            f"/group/{gid}?"
            + urlencode({k: v for k, v in params.items() if v not in ("", "all") or k == "all"})
            + "#all"
        )

    context = {}
    if gid == "appearance":
        context = _site_context(session)
    if gid == "database":
        context = {
            "pg_content": session.pg.read() if pg_content is None else pg_content,
            "pg_errors": pg_errors or [],
            "autotune": parameters(session.pg.autotune()),
            "local_file": LOCAL_FILE,
            "pg_available": session.pg.available,
        }
    advanced_sources: list[tuple[str, list[tuple[str, int]]]] = []
    if gid == ADVANCED:
        for src, count in sources:
            head = "modules/*.cfg" if src.startswith("modules/") else src.split(" · ", 1)[0]
            if not advanced_sources or advanced_sources[-1][0] != head:
                advanced_sources.append((head, []))
            advanced_sources[-1][1].append((src, count))
    return render(
        request,
        "group.html",
        status=status,
        nav=gid,
        group=group,
        featured=featured,
        total=len(everything),
        show_all=show_all,
        q=q,
        mode=mode,
        sub=sub,
        filters=FILTERS,
        sections=sections,
        listed_total=len(listed),
        page=page,
        pages=pages,
        page_url=page_url,
        advanced_sources=advanced_sources,
        back=request.url.path + ("?" + request.url.query if request.url.query else ""),
        CHANGED=CHANGED,
        DEFAULT=DEFAULT,
        **context,
    )


async def settings_save(request: Request) -> Response:
    """The form of the start page or of a group: several settings at once."""
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    form = await read_form(request, max_fields=400)
    view = field(form, "view")
    if view != "start":
        _group_or_404(view)
    changed, errors, posted = apply_form(session, t, form)
    if changed:
        _save(session, t, changed)
    if errors:
        session.flash("error", t("flash.fix_errors", n=len(errors)))
        if view == "start":
            return start_view(request, errors, posted, 400)
        return group_view(request, view, errors, posted, 400)
    if not changed:
        session.flash("info", t("flash.unchanged"))
    target = "/start" if view == "start" else f"/group/{view}"
    return redirect(target + "#form")


# --- search -------------------------------------------------------------------------------


async def search_page(request: Request) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    q = request.query_params.get("q", "").strip()
    results: list[tuple[object, list[Row], int]] = []
    total = 0
    if q:
        found = session.index.search(q)
        total = len(found)
        by_group: dict[str, list[Setting]] = {}
        for s in found:
            by_group.setdefault(session.index.group(s).id, []).append(s)
        for group in GROUPS:
            items = by_group.get(group.id)
            if items:
                # Featured (human-labelled) settings first.
                items.sort(key=lambda s: (s.scope, s.key) not in session.index.featured_of)
                results.append((group, rows(session, t, items[:SEARCH_PER_GROUP]), len(items)))
    return render(request, "search.html", nav="find", q=q, results=results, total=total, CHANGED=CHANGED)


async def settings_list(request: Request) -> Response:
    """The former list page: now the search."""
    q = request.query_params.get("q", "")
    return redirect("/search" + ("?" + urlencode({"q": q}) if q else ""))


# --- one setting ------------------------------------------------------------------------------


async def setting_edit(request: Request) -> Response:
    session: Session = request.app.state.session
    setting = find_setting(session, request.query_params.get("scope", ""), request.query_params.get("key", ""))
    gid = session.index.group(setting).id
    back = safe_back(request.query_params.get("back", ""), f"/group/{gid}")
    return edit_page(request, setting, back)


def edit_page(
    request: Request, setting: Setting, back: str, value: str | None = None, error: str = "", status: int = 200
):
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    ws = session.workspace
    fv = field_view(session, t, setting, value, error, name="value")
    return render(
        request,
        "setting.html",
        status=status,
        nav=session.index.group(setting).id,
        s=setting,
        fv=fv,
        group=session.index.group(setting),
        source=source(setting),
        back=back,
        recreate=ws.services_to_recreate([setting.env]),
        note=i18n.core_message(t.lang, setting.note) if setting.note else "",
        warning=t.setting_warning(setting),
        CHANGED=CHANGED,
    )


async def setting_set(request: Request) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    form = await read_form(request)
    setting = find_setting(session, field(form, "scope"), field(form, "key"))
    back = safe_back(field(form, "back"), f"/group/{session.index.group(setting).id}")
    value = field(form, "value").replace("\r\n", "\n")
    ws = session.workspace
    if _same(setting, value, ws.current(setting)):
        session.flash("info", t("flash.unchanged"))
    else:
        error = ws.set(setting, value)
        if error:
            return edit_page(request, setting, back, value=value, error=i18n.core_message(t.lang, error), status=400)
        _save(session, t, [setting])
    return redirect("/settings/edit?" + urlencode({"scope": setting.scope, "key": setting.key, "back": back}))


async def setting_unset(request: Request) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    form = await read_form(request)
    setting = find_setting(session, field(form, "scope"), field(form, "key"))
    back = safe_back(field(form, "back"), f"/group/{session.index.group(setting).id}")
    error = session.workspace.unset(setting)
    if error:
        return edit_page(request, setting, back, error=i18n.core_message(t.lang, error), status=400)
    _save(session, t, [setting])
    return redirect("/settings/edit?" + urlencode({"scope": setting.scope, "key": setting.key, "back": back}))


# --- site/ -----------------------------------------------------------------------------


def _site_context(session: Session) -> dict:
    site = session.site
    files = {slot.id: site.slot_files(slot) for slot in SLOTS}
    lang_rows: dict[str, list[tuple[str, object]]] = {}
    for slot in SLOTS:
        if slot.param == "lang":
            present = {f.param: f for f in files[slot.id]}
            langs = list(dict.fromkeys(session.ui_languages + sorted(present)))
            lang_rows[slot.id] = [(lang, present.get(lang)) for lang in langs]
    return {
        "site_groups": [(title, [SLOTS_BY_ID[i] for i in ids]) for title, ids in SITE_GROUPS],
        "files": files,
        "lang_rows": lang_rows,
        "site": site,
        "site_path": _display_path(session, site.root),
        "mtime": lambda f: int((site.root / f.path).stat().st_mtime),
        "labels": session.language_labels,
        "known": session.known_languages,
        "IMAGE": IMAGE,
        "slots": SLOTS_BY_ID,
        "ui_languages": session.ui_languages,
    }


def _slot(value: str) -> Slot:
    slot = SLOTS_BY_ID.get(value)
    if slot is None:
        raise HTTPException(404, "Unknown site file type")
    return slot


async def site_page(request: Request) -> Response:
    return redirect("/group/appearance#content")


def _display_path(session: Session, path: Path) -> str:
    try:
        return str(path.relative_to(session.project)) + "/"
    except ValueError:
        return str(path) + "/"


async def site_file(request: Request) -> Response:
    """An image of site/ for the preview (only known image files)."""
    session: Session = request.app.state.session
    found = session.site.find(request.query_params.get("path", ""))
    if found is None or found.slot.kind != IMAGE:
        raise HTTPException(404, "No such image")
    data = session.site.read(found.slot, found.name)
    response = Response(data, media_type=CONTENT_TYPES[found.name.rsplit(".", 1)[-1].lower()])
    response.headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    return response


def _param(t: i18n.Translator, slot: Slot, value: str, upload_name: str = "") -> str:
    """The {ext}/{lang}/{name} value from the form (ext: from the uploaded file's name)."""
    if slot.param == "ext":
        ext = upload_name.rsplit(".", 1)[-1].lower() if "." in upload_name else ""
        if ext not in slot.exts:
            raise SiteError(t("site.bad_ext", slot=t.slot_title(slot), exts=", ".join("." + e for e in slot.exts)))
        return ext
    return value.strip()


def _site_back(form: FormData, slot: Slot) -> str:
    return safe_back(field(form, "back"), "/group/appearance") + f"#{slot.id}"


def _report(session: Session, t: i18n.Translator, slot: Slot, name: str, check) -> None:
    extra = f" ({check.info})" if check.info else ""
    session.flash(
        "ok", t("flash.site_saved", path=f"{slot.dir}/{name}", extra=extra, services=", ".join(slot.services))
    )
    for warning in check.warnings:
        session.flash("warn", f"{slot.dir}/{name}: {i18n.core_message(t.lang, warning)}")


async def site_upload(request: Request) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    form = await read_form(request)
    slot = _slot(field(form, "slot"))
    back = _site_back(form, slot)
    upload = form.get("file")
    if not isinstance(upload, UploadFile) or not upload.filename:
        session.flash("error", t("site.choose_file", slot=t.slot_title(slot)))
        return redirect(back)
    try:
        name = slot.filename(_param(t, slot, field(form, "param"), upload.filename))
        data = await upload.read(slot.max_size + 1)
        check = session.site.write(slot, name, data, session.known_languages)
    except SiteError as exc:
        session.flash("error", i18n.core_message(t.lang, str(exc)))
        return redirect(back)
    if check.ok:
        _report(session, t, slot, name, check)
    else:
        errors = "; ".join(i18n.core_message(t.lang, e) for e in check.errors)
        session.flash("error", t("site.not_saved", upload=upload.filename, path=f"{slot.dir}/{name}", errors=errors))
    return redirect(back)


async def site_remove(request: Request) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    form = await read_form(request)
    slot = _slot(field(form, "slot"))
    back = _site_back(form, slot)
    name = field(form, "name")
    try:
        removed = session.site.remove(slot, name)
    except SiteError as exc:
        session.flash("error", i18n.core_message(t.lang, str(exc)))
        return redirect(back)
    if removed:
        session.flash("ok", t("flash.site_removed", path=f"{slot.dir}/{name}", services=", ".join(slot.services)))
    return redirect(back)


async def site_edit(request: Request) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    slot = _slot(request.query_params.get("slot", ""))
    if not slot.editable_as_text:
        raise HTTPException(404, "Images are uploaded, not edited")
    try:
        name = slot.filename(request.query_params.get("param", "").strip())
        path = session.site.resolve(slot, name)
    except SiteError as exc:
        session.flash("error", i18n.core_message(t.lang, str(exc)))
        return redirect(f"/group/appearance#{slot.id}")
    template = session.site.template(slot, name)
    if request.query_params.get("from") == "template" and template is not None:
        content = template
    elif path.is_file():
        try:
            content = path.read_text(encoding="utf-8-sig")
        except UnicodeDecodeError:
            session.flash("error", t("site.not_utf8", path=f"{slot.dir}/{name}"))
            return redirect(f"/group/appearance#{slot.id}")
    else:
        content = ""
    return edit_text_page(request, slot, name, content, exists=path.is_file(), has_template=template is not None)


def edit_text_page(request, slot, name, content, exists, has_template, errors=(), status=200):
    return render(
        request,
        "site_edit.html",
        status=status,
        nav="appearance",
        slot=slot,
        name=name,
        param=slot.regex.fullmatch(name).group(slot.param) if slot.param else "",
        content=content,
        exists=exists,
        has_template=has_template,
        errors=list(errors),
    )


async def site_save(request: Request) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    form = await read_form(request)
    slot = _slot(field(form, "slot"))
    if not slot.editable_as_text:
        raise HTTPException(400, "Images are uploaded, not edited")
    content = field(form, "content").replace("\r\n", "\n")
    try:
        name = slot.filename(field(form, "param").strip())
        path = session.site.resolve(slot, name)
        check = session.site.write(slot, name, content.encode("utf-8"), session.known_languages)
    except SiteError as exc:
        session.flash("error", i18n.core_message(t.lang, str(exc)))
        return redirect(f"/group/appearance#{slot.id}")
    if not check.ok:
        has_template = session.site.template(slot, name) is not None
        errors = [i18n.core_message(t.lang, e) for e in check.errors]
        return edit_text_page(request, slot, name, content, path.is_file(), has_template, errors, 400)
    _report(session, t, slot, name, check)
    return redirect(f"/group/appearance#{slot.id}")


# --- PostgreSQL ------------------------------------------------------------------------


async def postgres_page(request: Request) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    if request.method == "POST":
        form = await read_form(request)
        content = field(form, "content")
        errors = session.pg.write(content)
        if errors:
            errors = [i18n.core_message(t.lang, e) for e in errors]
            return group_view(request, "database", status=400, pg_content=content, pg_errors=errors)
        session.flash("ok", t("flash.pg_saved", file=LOCAL_FILE))
    return redirect("/group/database#postgres")


# --- summary and finish -------------------------------------------------------------------


async def summary(request: Request) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    ws = session.workspace
    changed = []
    why: dict[str, list[str]] = {}
    for env in sorted(ws.saved_changes):
        setting = session.index.by_env(env)
        f = session.index.featured_of.get((setting.scope, setting.key)) if setting else None
        label = t.featured_label(f) if f else (setting.key if setting else env)
        before, after = session.initial.get(env), ws.env.get(env)
        if before == after:
            continue  # changed and changed back
        secret = setting is not None and is_secret(setting)
        changed.append((label, setting, before, after, secret))
        for service in ws.services_to_recreate([env]):
            why.setdefault(service, []).append(label)
    site_changes = sorted(session.site.changes.items())
    for path, _ in site_changes:
        directory = path.split("/", 1)[0]
        for slot in SLOTS:
            if slot.dir == directory:
                for service in slot.services:
                    why.setdefault(service, []).append(path)
                break
    if session.pg.changed:
        why.setdefault("db", []).append(LOCAL_FILE)
    recreate, restart = session.pending()
    return render(
        request,
        "summary.html",
        nav="summary",
        changed=changed,
        site_changes=site_changes,
        pg_changed=session.pg.changed,
        backup_file=BACKUP_FILE,
        backup_dir=_display_path(session, session.site.backup_dir) if session.site.changes else "",
        apply_file=APPLY_FILE,
        restart_file=RESTART_FILE,
        why={k: list(dict.fromkeys(v)) for k, v in why.items()},
        recreate=recreate,
        restart=restart,
    )


# --- history (snapshots of the configuration) ----------------------------------------------


def _history_rows(session: Session) -> list[tuple]:
    rows = []
    for snap in session.history.snapshots():
        summary = Summary.from_dict(snap.changes) if snap.changes else None
        rows.append((snap, summary))
    return rows


async def history_page(request: Request) -> Response:
    session: Session = request.app.state.session
    return render(request, "history.html", nav="history", rows=_history_rows(session))


async def history_view(request: Request) -> Response:
    session: Session = request.app.state.session
    t = i18n.Translator(pick_language(request))
    try:
        snap = session.history.get(request.query_params.get("id", ""))
    except HistoryError as exc:
        raise HTTPException(404, t("history.unknown")) from exc
    diffs = session.history.diff(snap)
    summary = Summary.from_dict(snap.changes) if snap.changes else None
    removes = [d.name for d in diffs if d.status == "added" and d.name != PG_AUTOTUNE]
    return render(
        request, "history_view.html", nav="history", snap=snap, diffs=diffs, summary=summary, removes=removes,
        autotune=PG_AUTOTUNE,
    )  # fmt: skip


async def history_restore(request: Request) -> Response:
    session: Session = request.app.state.session
    form = await read_form(request)
    t = i18n.Translator(pick_language(request))
    snap_id = field(form, "id")
    try:
        snap = session.history.get(snap_id)
    except HistoryError as exc:
        raise HTTPException(404, t("history.unknown")) from exc
    if field(form, "confirm") != "1":
        session.flash("error", t("history.not_confirmed"))
        return RedirectResponse("/history/view?" + urlencode({"id": snap.id}), 303)
    try:
        result = session.history.restore(snap, "web-restore", session.workspace.compose)
    except HistoryError as exc:
        session.flash("error", str(exc))
        return RedirectResponse("/history/view?" + urlencode({"id": snap.id}), 303)
    # The session's view of the files: the restored values are changes of this session.
    ws = session.workspace
    ws.reload()
    ws.saved_changes |= set(result.summary.env_keys) - {"(comments or formatting)"}
    for name in (*result.summary.site_added, *result.summary.site_changed, *result.summary.site_removed):
        session.site.changes[name.removeprefix(SITE)] = "restored"
    if PG_LOCAL in result.summary.postgres:
        session.pg.changed = True
    session.flash("ok", t("history.restored", id=snap.id, before=result.before.id))
    return RedirectResponse("/summary", 303)


async def finish(request: Request) -> Response:
    session: Session = request.app.state.session
    await read_form(request)
    recreate, restart = session.finish()
    response = render(
        request,
        "finished.html",
        nav="",
        recreate=recreate,
        restart=restart,
        commands=container.apply_commands(recreate, restart),
        by_make=container.wrapped_by_make(),
        kept=session.kept_snapshot,
    )
    if session.stop is not None:
        response.background = BackgroundTask(session.stop)
    return response


async def http_error(request: Request, exc: HTTPException) -> Response:
    if request.app.state.session is None:
        return _secure(PlainTextResponse(str(exc.detail), exc.status_code))
    return _secure(render(request, "error.html", status=exc.status_code, nav="", message=exc.detail))


# --- no .env yet --------------------------------------------------------------------------------


async def init_page(request: Request) -> Response:
    """Create .env (and site/) like make init; then the editing session starts."""
    access: Access = request.app.state.access
    project: Path = request.app.state.project
    lang = pick_language(request)
    t = i18n.Translator(lang)
    error = ""
    if request.method == "POST":
        form = await request.form(max_files=0, max_fields=5)
        token = form.get("csrf")
        if not isinstance(token, str) or not hmac.compare_digest(token.encode(), access.csrf.encode()):
            raise HTTPException(403, t("error.csrf"))
        try:
            created = init_project(project)
        except BootstrapError as exc:
            error = str(exc)
        else:
            if request.app.state.session is None:
                request.app.state.session = request.app.state.new_session()
                request.app.state.session.stop = getattr(request.app.state, "session_stop", None)
            session: Session = request.app.state.session
            session.flash("ok", t("init.created", secrets=", ".join(created.secrets) or "-"))
            if created.angular_on_arm64:
                session.flash("warn", t("init.arm64"))
            return RedirectResponse("/start", 303)
    env_example, site_example, bundled = example_sources(project)
    html = templates.get_template("init.html").render(
        t=t,
        lang=lang,
        csrf=access.csrf,
        error=error,
        project=str(project),
        has_example=env_example is not None,
        bundled=bundled,
        has_site=(project / "site").exists(),
        site_example=site_example is not None,
        secrets=["POSTGRES_PASSWORD", "CRON_ADMIN_PASSWORD", "CRON_SECRET_KEY", "MCP_SECRET_KEY", "TWO_FACTOR_KEY"],
    )
    return HTMLResponse(html, 400 if error else 200)


def create_app(
    project: Path,
    catalog: Catalog | None,
    token: str,
    site_dir: Path | None = None,
    *,
    public_port: int | None = None,
    history_tool: str | None = None,
) -> Starlette:
    """public_port: the port the browser must use (None: any). history_tool: snapshot the
    configuration at the start of the session and finish it at the end (None: no snapshot)."""
    project = Path(project)
    access = Access(token, public_port)

    def new_session() -> Session:
        return Session(project, catalog, token, site_dir, access=access, history_tool=history_tool)

    @contextlib.asynccontextmanager
    async def lifespan(app):
        yield
        session = app.state.session
        if session is not None and not session.finished:
            # Ctrl-C / docker stop: same as Finish, make still asks before applying.
            recreate, restart = session.finish()
            log.info("session ended; to recreate: %s; to restart: %s", recreate or "-", restart or "-")

    routes = [
        Route("/", index),
        Route("/start", start_page),
        Route("/group/{gid}", group_page),
        Route("/search", search_page),
        Route("/settings", settings_list),
        Route("/settings/save", settings_save, methods=["POST"]),
        Route("/settings/edit", setting_edit),
        Route("/settings/set", setting_set, methods=["POST"]),
        Route("/settings/unset", setting_unset, methods=["POST"]),
        Route("/site", site_page),
        Route("/site/file", site_file),
        Route("/site/upload", site_upload, methods=["POST"]),
        Route("/site/remove", site_remove, methods=["POST"]),
        Route("/site/edit", site_edit),
        Route("/site/save", site_save, methods=["POST"]),
        Route("/postgres", postgres_page, methods=["GET", "POST"]),
        Route("/summary", summary),
        Route("/history", history_page),
        Route("/history/view", history_view),
        Route("/history/restore", history_restore, methods=["POST"]),
        Route("/finish", finish, methods=["POST"]),
        Route("/init", init_page, methods=["GET", "POST"]),
        Mount("/static", StaticFiles(directory=HERE / "static"), name="static"),
    ]
    app = Starlette(
        routes=routes,
        middleware=[Middleware(Guard)],
        exception_handlers={HTTPException: http_error},
        lifespan=lifespan,
    )
    app.state.access = access
    app.state.project = project
    app.state.new_session = new_session
    app.state.session = new_session() if (project / ".env").exists() else None
    return app


def serve(
    project: Path,
    catalog: Catalog | None,
    host: str,
    port: int,
    token: str | None = None,
    public_port: int | None = None,
    history: bool = True,
) -> int:
    """Run until Finish, Ctrl-C (SIGINT) or docker stop (SIGTERM); all three end the session
    the same way: apply files written, snapshot finished, the apply commands printed."""
    import signal
    import threading

    import uvicorn  # only needed here

    class Server(uvicorn.Server):
        def handle_exit(self, sig, frame) -> None:
            # Like uvicorn's, but the signal is not raised again after the shutdown (uvicorn
            # does that): Ctrl-C and docker stop end the session like Finish, the summary
            # below is printed and the exit status is 0. A second Ctrl-C still forces it.
            if self.should_exit and sig == signal.SIGINT:
                self.force_exit = True
            else:
                self.should_exit = True

    token = token or os.environ.get("CONFIGURATOR_TOKEN") or secrets.token_urlsafe(24)
    site_override = os.environ.get("CONFIGURATOR_SITE")
    app = create_app(
        project,
        catalog,
        token,
        Path(site_override) if site_override else None,
        public_port=public_port,
        history_tool="web" if history else None,
    )
    config = uvicorn.Config(app, host=host, port=port, log_level="warning", access_log=False, lifespan="on")
    server = Server(config)

    def exit_now() -> None:
        server.should_exit = True

    def stop() -> None:
        # After Finish: give the browser a moment to load the page's CSS and script first.
        threading.Timer(1.5, exit_now).start()

    app.state.session_stop = stop
    if app.state.session is not None:
        app.state.session.stop = stop
    print(container.banner(port, token, public_port, os.environ.get("CONFIGURATOR_SSH_HOST", "")), flush=True)
    if app.state.session is None:
        print(f"  No .env in {project} yet: the page offers to create it (like make init).\n", flush=True)
    print("Web configurator running.", flush=True)
    server.run()
    session = app.state.session
    if session is None:
        print("No .env was created; nothing changed.")
        return 0
    recreate, restart = session.finish()
    if session.workspace.saved_changes:
        print("Changed in .env: " + ", ".join(sorted(session.workspace.saved_changes)))
    for path, action in sorted(session.site.changes.items()):
        print(f"site/{path}: {action}")
    if session.pg.changed:
        print(f"{LOCAL_FILE}: written")
    if session.kept_snapshot is not None:
        print(f"The configuration before this session is saved as snapshot {session.kept_snapshot.id}.")
    print(container.apply_text(recreate, restart), flush=True)
    return 0
