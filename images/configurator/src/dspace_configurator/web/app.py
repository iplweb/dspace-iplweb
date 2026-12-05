"""Local web configurator (make web-configure): .env settings, site/ content, summary.

One user, one session: the server is started by make for the duration of an
editing session, bound to 127.0.0.1 on the host. Access needs the random token
from the URL make prints (exchanged for an HttpOnly cookie on the first visit);
every POST carries a CSRF token; the Host header must be 127.0.0.1/localhost
(no DNS rebinding). Changes are written to the files at once; nothing is
applied to running containers: "Finish" writes .configure-apply /
.configure-restart and make asks what to recreate after the container exits.
"""

import contextlib
import hashlib
import hmac
import logging
import os
import secrets
import time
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

from ..core.catalog import Catalog
from ..core.model import BACKEND, FRONTEND, SCOPES, STACK, Setting
from ..core.pgconf import LOCAL_FILE, PgLocal, parameters
from ..core.site import CONTENT_TYPES, IMAGE, SLOTS, SLOTS_BY_ID, SiteDir, SiteError, Slot, site_root
from ..core.workspace import APPLY_FILE, BACKUP_FILE, CHANGED, DEFAULT, RESTART_FILE, Workspace

log = logging.getLogger("dspace_configurator.web")

HERE = Path(__file__).parent
ALLOWED_HOSTS = {"127.0.0.1", "localhost", "[::1]"}
MAX_BODY = 12 * 1024 * 1024  # largest slot (banner, 8 MiB) plus form overhead
PAGE_SIZE = 50
SCOPE_LABELS = {STACK: "Stack", BACKEND: "DSpace backend", FRONTEND: "User interface"}
FILTERS = {"all": "All settings", "set": "Set in .env", "changed": "Differs from default"}
GROUPS = (
    ("Branding", ("logo", "favicon-svg", "favicon-png", "favicon-ico", "banner")),
    ("Texts administrators can edit later in the UI", ("licence", "licence-lang", "privacy", "end-user-agreement")),
    ("Look and translations", ("css", "i18n", "ui-config")),
)


class Session:
    """The state of one editing session (one browser user)."""

    def __init__(self, project: Path, catalog: Catalog | None, token: str, site_dir: Path | None = None):
        self.project = Path(project)
        self.catalog = catalog
        self.workspace = Workspace(self.project, catalog)
        self.token = token
        self.cookie_name = "dspace_configurator_" + hashlib.sha256(token.encode()).hexdigest()[:10]
        self.cookie_value = secrets.token_urlsafe(32)
        self.csrf = secrets.token_urlsafe(32)
        self.started = time.strftime("%Y%m%d-%H%M%S")
        root = site_dir or site_root(self.project, self.workspace.env.get("SITE_DIR"))
        self.site = SiteDir(
            root,
            backup_dir=self.project / ".configure-backup" / self.started / "site",
            example_dir=self.project / "site.example",
        )
        self.pg = PgLocal(self.project)
        self.flashes: list[tuple[str, str]] = []
        self.finished = False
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
        recreate, restart = self.pending()
        self.workspace.write_apply_file(recreate=recreate, restart=restart)
        self.finished = True
        return recreate, restart


# --- middleware --------------------------------------------------------------------


def _hostname(host: str) -> str:
    host = host.strip().lower()
    if host.startswith("["):
        return host.split("]", 1)[0] + "]"
    return host.rsplit(":", 1)[0] if ":" in host else host


class Guard(BaseHTTPMiddleware):
    """Host check, token -> cookie exchange, cookie check, POST origin and size checks."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        session: Session = request.app.state.session
        if _hostname(request.headers.get("host", "")) not in ALLOWED_HOSTS:
            return PlainTextResponse("Forbidden: open the configurator at 127.0.0.1 or localhost.", 403)
        token = request.query_params.get("token")
        if token is not None:
            if not hmac.compare_digest(token.encode(), session.token.encode()):
                return _forbidden("The token in the address is wrong. Use the address make printed.")
            params = [(k, v) for k, v in request.query_params.multi_items() if k != "token"]
            target = request.url.path + ("?" + urlencode(params) if params else "")
            response = RedirectResponse(target, 303)
            response.set_cookie(session.cookie_name, session.cookie_value, httponly=True, samesite="strict", path="/")
            return _secure(response)
        cookie = request.cookies.get(session.cookie_name, "")
        if not hmac.compare_digest(cookie.encode(), session.cookie_value.encode()):
            return _forbidden("Open the configurator with the address make printed (it ends with ?token=…).")
        if request.method not in ("GET", "HEAD"):
            if request.headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none"):
                return PlainTextResponse("Forbidden: cross-site request.", 403)
            # "null": an origin the browser hides (privacy settings); the CSRF token still applies.
            origin = request.headers.get("origin")
            if origin and origin != "null" and _hostname(urlsplit(origin).netloc) not in ALLOWED_HOSTS:
                return PlainTextResponse("Forbidden: cross-site request.", 403)
            length = request.headers.get("content-length")
            if length is None or not length.isdigit():
                return PlainTextResponse("Length required.", 411)
            if int(length) > MAX_BODY:
                return PlainTextResponse(f"Too large (at most {MAX_BODY // 1024 // 1024} MiB).", 413)
        return _secure(await call_next(request))


def _forbidden(message: str) -> Response:
    return _secure(HTMLResponse(f"<!doctype html><title>Forbidden</title><p>{message}</p>", 403))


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


# --- helpers -------------------------------------------------------------------------

templates = jinja2.Environment(
    loader=jinja2.FileSystemLoader(HERE / "templates"), autoescape=True, undefined=jinja2.StrictUndefined
)


def render(request: Request, template: str, status: int = 200, **context) -> HTMLResponse:
    session: Session = request.app.state.session
    flashes, session.flashes = session.flashes, []
    recreate, restart = session.pending()
    html = templates.get_template(template).render(
        request=request,
        session=session,
        csrf=session.csrf,
        flashes=flashes,
        pending_recreate=recreate,
        pending_restart=restart,
        catalog=session.catalog,
        **context,
    )
    return HTMLResponse(html, status)


async def read_form(request: Request) -> FormData:
    form = await request.form(max_files=1, max_fields=20, max_part_size=3 * 1024 * 1024)
    token = form.get("csrf")
    if not isinstance(token, str) or not hmac.compare_digest(token.encode(), request.app.state.session.csrf.encode()):
        raise HTTPException(403, "Invalid or missing CSRF token: reload the page and try again.")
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


# --- settings ------------------------------------------------------------------------


async def index(request: Request) -> Response:
    return redirect("/settings")


async def settings_list(request: Request) -> Response:
    session: Session = request.app.state.session
    ws = session.workspace
    scope = request.query_params.get("scope", STACK)
    if scope not in SCOPES:
        scope = STACK
    q = request.query_params.get("q", "")
    mode = request.query_params.get("filter", "all")
    if mode not in FILTERS:
        mode = "all"
    rows = ws.search(scope, q, changed_only=mode != "all")
    if mode == "changed":
        rows = [s for s in rows if ws.status(s) == CHANGED]
    try:
        page = max(1, int(request.query_params.get("page", "1")))
    except ValueError:
        page = 1
    pages = max(1, (len(rows) + PAGE_SIZE - 1) // PAGE_SIZE)
    page = min(page, pages)
    shown = rows[(page - 1) * PAGE_SIZE : page * PAGE_SIZE]
    groups: list[tuple[str, list[Setting]]] = []
    for setting in shown:
        if not groups or groups[-1][0] != setting.group:
            groups.append((setting.group, []))
        groups[-1][1].append(setting)
    back = str(request.url.path) + ("?" + request.url.query if request.url.query else "")
    counts = {s: len(ws.settings[s]) for s in SCOPES}
    return render(
        request,
        "settings.html",
        nav="settings",
        scope=scope,
        scopes=SCOPE_LABELS,
        counts=counts,
        q=q,
        mode=mode,
        filters=FILTERS,
        groups=groups,
        total=len(rows),
        page=page,
        pages=pages,
        page_url=lambda p: "/settings?" + urlencode({"scope": scope, "q": q, "filter": mode, "page": p}),
        back=back,
        ws=ws,
        CHANGED=CHANGED,
        DEFAULT=DEFAULT,
    )


async def setting_edit(request: Request) -> Response:
    session: Session = request.app.state.session
    setting = find_setting(session, request.query_params.get("scope", ""), request.query_params.get("key", ""))
    back = safe_back(request.query_params.get("back", ""), f"/settings?scope={setting.scope}")
    return edit_page(request, setting, back)


def edit_page(
    request: Request, setting: Setting, back: str, value: str | None = None, error: str = "", status: int = 200
):
    session: Session = request.app.state.session
    ws = session.workspace
    current = ws.current(setting)
    if value is None:
        value = current if current is not None else (setting.default or "")
    return render(
        request,
        "setting.html",
        status=status,
        nav="settings",
        s=setting,
        current=current,
        value=value,
        error=error,
        back=back,
        status_=ws.status(setting),
        services=ws.services_to_recreate([setting.env]),
        scopes=SCOPE_LABELS,
        CHANGED=CHANGED,
    )


async def setting_set(request: Request) -> Response:
    session: Session = request.app.state.session
    form = await read_form(request)
    setting = find_setting(session, field(form, "scope"), field(form, "key"))
    back = safe_back(field(form, "back"), f"/settings?scope={setting.scope}")
    value = field(form, "value").replace("\r\n", "\n")
    ws = session.workspace
    error = ws.set(setting, value)
    if error:
        return edit_page(request, setting, back, value=value, error=error, status=400)
    _save(session, setting)
    return redirect("/settings/edit?" + urlencode({"scope": setting.scope, "key": setting.key, "back": back}))


async def setting_unset(request: Request) -> Response:
    session: Session = request.app.state.session
    form = await read_form(request)
    setting = find_setting(session, field(form, "scope"), field(form, "key"))
    back = safe_back(field(form, "back"), f"/settings?scope={setting.scope}")
    error = session.workspace.unset(setting)
    if error:
        return edit_page(request, setting, back, error=error, status=400)
    _save(session, setting)
    return redirect("/settings/edit?" + urlencode({"scope": setting.scope, "key": setting.key, "back": back}))


def _save(session: Session, setting: Setting) -> None:
    ws = session.workspace
    # .env.bak: the file as it was before this session (first save only).
    changed = ws.save(backup=not ws.saved_changes)
    if changed:
        current = ws.current(setting)
        what = "removed from .env (default applies)" if current is None else "saved"
        session.flash(
            "ok",
            f"{setting.key}: {what}. Applies after recreating: {', '.join(ws.services_to_recreate([setting.env]))}.",
        )
    else:
        session.flash("info", f"{setting.key}: unchanged.")


# --- site/ -----------------------------------------------------------------------------


def _slot(value: str) -> Slot:
    slot = SLOTS_BY_ID.get(value)
    if slot is None:
        raise HTTPException(404, "Unknown site file type")
    return slot


async def site_page(request: Request) -> Response:
    session: Session = request.app.state.session
    site = session.site
    files = {slot.id: site.slot_files(slot) for slot in SLOTS}
    rows: dict[str, list[tuple[str, object]]] = {}
    for slot in SLOTS:
        if slot.param == "lang":
            present = {f.param: f for f in files[slot.id]}
            langs = list(dict.fromkeys(session.ui_languages + sorted(present)))
            rows[slot.id] = [(lang, present.get(lang)) for lang in langs]
    groups = [(title, [SLOTS_BY_ID[i] for i in ids]) for title, ids in GROUPS]
    return render(
        request,
        "site.html",
        nav="site",
        groups=groups,
        files=files,
        rows=rows,
        site=site,
        site_path=_display_path(session, site.root),
        mtime=lambda f: int((site.root / f.path).stat().st_mtime),
        labels=session.language_labels,
        known=session.known_languages,
        IMAGE=IMAGE,
    )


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


def _param(slot: Slot, value: str, upload_name: str = "") -> str:
    """The {ext}/{lang}/{name} value from the form (ext: from the uploaded file's name)."""
    if slot.param == "ext":
        ext = upload_name.rsplit(".", 1)[-1].lower() if "." in upload_name else ""
        if ext not in slot.exts:
            raise SiteError(f"{slot.title}: expected a file ending in " + ", ".join("." + e for e in slot.exts))
        return ext
    return value.strip()


def _report(session: Session, slot: Slot, name: str, check) -> None:
    services = ", ".join(slot.services)
    extra = f" ({check.info})" if check.info else ""
    session.flash("ok", f"Saved {slot.dir}/{name}{extra}. Applies after restarting: {services}.")
    for warning in check.warnings:
        session.flash("warn", f"{slot.dir}/{name}: {warning}")


async def site_upload(request: Request) -> Response:
    session: Session = request.app.state.session
    form = await read_form(request)
    slot = _slot(field(form, "slot"))
    upload = form.get("file")
    if not isinstance(upload, UploadFile) or not upload.filename:
        session.flash("error", f"{slot.title}: choose a file first.")
        return redirect(f"/site#{slot.id}")
    try:
        name = slot.filename(_param(slot, field(form, "param"), upload.filename))
        data = await upload.read(slot.max_size + 1)
        check = session.site.write(slot, name, data, session.known_languages)
    except SiteError as exc:
        session.flash("error", str(exc))
        return redirect(f"/site#{slot.id}")
    if check.ok:
        _report(session, slot, name, check)
    else:
        session.flash("error", f"{upload.filename} not saved as {slot.dir}/{name}: " + "; ".join(check.errors))
    return redirect(f"/site#{slot.id}")


async def site_remove(request: Request) -> Response:
    session: Session = request.app.state.session
    form = await read_form(request)
    slot = _slot(field(form, "slot"))
    name = field(form, "name")
    try:
        removed = session.site.remove(slot, name)
    except SiteError as exc:
        session.flash("error", str(exc))
        return redirect(f"/site#{slot.id}")
    if removed:
        session.flash("ok", f"Removed {slot.dir}/{name}. Applies after restarting: {', '.join(slot.services)}.")
    return redirect(f"/site#{slot.id}")


async def site_edit(request: Request) -> Response:
    session: Session = request.app.state.session
    slot = _slot(request.query_params.get("slot", ""))
    if not slot.editable_as_text:
        raise HTTPException(404, "Images are uploaded, not edited")
    try:
        name = slot.filename(request.query_params.get("param", "").strip())
        path = session.site.resolve(slot, name)
    except SiteError as exc:
        session.flash("error", str(exc))
        return redirect(f"/site#{slot.id}")
    template = session.site.template(slot, name)
    if request.query_params.get("from") == "template" and template is not None:
        content = template
    elif path.is_file():
        try:
            content = path.read_text(encoding="utf-8-sig")
        except UnicodeDecodeError:
            session.flash("error", f"{slot.dir}/{name} is not UTF-8 text; upload a new file instead.")
            return redirect(f"/site#{slot.id}")
    else:
        content = ""
    return edit_text_page(request, slot, name, content, exists=path.is_file(), has_template=template is not None)


def edit_text_page(request, slot, name, content, exists, has_template, errors=(), status=200):
    return render(
        request,
        "site_edit.html",
        status=status,
        nav="site",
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
        session.flash("error", str(exc))
        return redirect(f"/site#{slot.id}")
    if not check.ok:
        has_template = session.site.template(slot, name) is not None
        return edit_text_page(request, slot, name, content, path.is_file(), has_template, check.errors, 400)
    _report(session, slot, name, check)
    return redirect(f"/site#{slot.id}")


# --- PostgreSQL ------------------------------------------------------------------------


async def postgres_page(request: Request) -> Response:
    session: Session = request.app.state.session
    if request.method == "POST":
        form = await read_form(request)
        content = field(form, "content")
        errors = session.pg.write(content)
        if errors:
            return pg_page(request, content, errors, 400)
        session.flash("ok", f"Saved {LOCAL_FILE}. Applies after recreating: db.")
        return redirect("/postgres")
    return pg_page(request, session.pg.read(), [])


def pg_page(request, content, errors, status=200):
    session: Session = request.app.state.session
    autotune = session.pg.autotune()
    return render(
        request,
        "postgres.html",
        status=status,
        nav="postgres",
        content=content,
        errors=errors,
        autotune=parameters(autotune),
        local_file=LOCAL_FILE,
        available=session.pg.available,
    )


# --- summary and finish -------------------------------------------------------------------


async def summary(request: Request) -> Response:
    session: Session = request.app.state.session
    ws = session.workspace
    changed = []
    for key in sorted(ws.saved_changes):
        # The backend/UI key (dspace.name) says more than the variable (dspace__P__name).
        setting = next((s for scope in (BACKEND, FRONTEND, STACK) for s in ws.settings[scope] if s.env == key), None)
        changed.append((key, setting, ws.env.get(key)))
    return render(
        request,
        "summary.html",
        nav="summary",
        changed=changed,
        site_changes=sorted(session.site.changes.items()),
        pg_changed=session.pg.changed,
        backup_file=BACKUP_FILE,
        backup_dir=_display_path(session, session.site.backup_dir) if session.site.changes else "",
        apply_file=APPLY_FILE,
        restart_file=RESTART_FILE,
    )


async def finish(request: Request) -> Response:
    session: Session = request.app.state.session
    await read_form(request)
    recreate, restart = session.finish()
    response = render(request, "finished.html", nav="", recreate=recreate, restart=restart)
    if session.stop is not None:
        response.background = BackgroundTask(session.stop)
    return response


async def http_error(request: Request, exc: HTTPException) -> Response:
    return _secure(render(request, "error.html", status=exc.status_code, nav="", message=exc.detail))


def create_app(project: Path, catalog: Catalog | None, token: str, site_dir: Path | None = None) -> Starlette:
    session = Session(project, catalog, token, site_dir)

    @contextlib.asynccontextmanager
    async def lifespan(app):
        yield
        if not session.finished:
            # Ctrl-C / docker stop: same as Finish, make still asks before applying.
            recreate, restart = session.finish()
            log.info("session ended; to recreate: %s; to restart: %s", recreate or "-", restart or "-")

    routes = [
        Route("/", index),
        Route("/settings", settings_list),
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
        Route("/finish", finish, methods=["POST"]),
        Mount("/static", StaticFiles(directory=HERE / "static"), name="static"),
    ]
    app = Starlette(
        routes=routes,
        middleware=[Middleware(Guard)],
        exception_handlers={HTTPException: http_error},
        lifespan=lifespan,
    )
    app.state.session = session
    return app


def serve(project: Path, catalog: Catalog | None, host: str, port: int, token: str | None = None) -> int:
    import uvicorn  # only needed here

    token = token or os.environ.get("CONFIGURATOR_TOKEN") or secrets.token_urlsafe(24)
    site_override = os.environ.get("CONFIGURATOR_SITE")
    app = create_app(project, catalog, token, Path(site_override) if site_override else None)
    config = uvicorn.Config(app, host=host, port=port, log_level="warning", access_log=False, lifespan="on")
    server = uvicorn.Server(config)

    def stop() -> None:
        server.should_exit = True

    app.state.session.stop = stop
    if not os.environ.get("CONFIGURATOR_TOKEN"):
        print(f"Open http://127.0.0.1:{port}/?token={token}", flush=True)
    print("Web configurator running. Press Ctrl-C here, or Finish in the browser, to end.", flush=True)
    server.run()
    session = app.state.session
    if session.workspace.saved_changes:
        print("Changed in .env: " + ", ".join(sorted(session.workspace.saved_changes)))
    for path, action in sorted(session.site.changes.items()):
        print(f"site/{path}: {action}")
    if session.pg.changed:
        print(f"{LOCAL_FILE}: written")
    return 0
