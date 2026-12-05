#!/usr/bin/env python3
"""Take the screenshots used in README.md and the documentation site.

Visitor pages are shown in any of the designer's ready-made sets without
publishing anything: the script serves a small page at
``<site>/admin/appearance/__shot`` inside the browser (Playwright routing,
nothing reaches the server) that frames the real page and posts it the theme,
exactly as the designer's preview does. The designer itself needs an
administrator account.

Nothing on the site is changed: every request that could write (anything but
GET/HEAD/OPTIONS to the REST API, except logging in) is refused in the
browser, and the designer's draft lives in the browser's local storage only.

Placeholder content of a test site can be hidden in the pictures, in the
browser only: ``--logo`` replaces the logo, ``--replace OLD=NEW`` replaces a
text (repeatable)::

    uv run --no-project --with playwright python scripts/docs-screenshots.py \\
        https://repo.example.org --admin-email admin@example.org \\
        --admin-password-file ~/.dspace-pw --logo docs/img/demo-logo.svg

The ready-made sets are read from ``presets.json`` (``--presets``), dumped from
the engine with::

    npx tsx -e "import {PRESETS} from './images/frontend/overlay/src/app/appearance/engine/presets'; \\
      console.log(JSON.stringify(Object.fromEntries(PRESETS.map(p => [p.id, p.theme]))))" > presets.json

``--only name,name`` takes some of the pictures; ``--list`` lists them.
"""

from __future__ import annotations

import argparse
import base64
import json
import pathlib
import sys
from collections.abc import Callable
from urllib.parse import urlsplit

from playwright.sync_api import BrowserContext, Frame, Page, Route, sync_playwright

# Headless Chrome's own user agent gets DSpace's bot cache (stale pages).
USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
HARNESS_PATH = "/admin/appearance/__shot"
HARNESS = """<!DOCTYPE html><html><head><title>shot</title>
<style>html,body{margin:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}</style></head>
<body><iframe id="f"></iframe><script>
window.__theme = null; window.__mode = 'light';
addEventListener('message', (e) => { if (e.data && e.data.type === 'ap-frame-ready') send(); });
function send() {
  document.getElementById('f').contentWindow.postMessage(
    { type: 'ap-preview', theme: window.__theme, mode: window.__mode }, location.origin);
}
</script></body></html>"""
# Hides the cookie banner and replaces texts and the logo in a page.
CLEAN = r"""
([replacements, logo, hide]) => {
  // list entries (results, recent items) that show a hidden text
  for (const word of hide) {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const doomed = [];
    let t;
    while ((t = w.nextNode())) {
      if (!t.textContent.toLowerCase().includes(word.toLowerCase())) continue;
      const entry = t.parentElement && t.parentElement.closest(
        'ds-listable-object-component-loader, ds-themed-listable-object-component-loader, li, .card');
      if (entry) doomed.push(entry);
    }
    doomed.forEach((e) => e.remove());
  }
  if (!document.getElementById('docs-shot-style')) {
    const st = document.createElement('style');
    st.id = 'docs-shot-style';
    st.textContent = '#orejime, .klaro, #klaro, ds-system-wide-alert-banner { display: none !important; }';
    document.head.appendChild(st);
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    for (const [from, to] of replacements) {
      if (n.textContent.includes(from)) n.textContent = n.textContent.split(from).join(to);
    }
  }
  if (logo) {
    for (const img of document.querySelectorAll('header img, .navbar-brand img, ds-header img, ds-themed-header img')) {
      if (!img.closest('ds-iplweb-quick-search-dialog') && img.src !== logo) img.src = logo;
    }
  }
}
"""


class Shooter:
    def __init__(self, args: argparse.Namespace, ctx: BrowserContext, admin: BrowserContext | None):
        self.args = args
        self.base = args.base.rstrip("/")
        self.ctx = ctx
        self.admin = admin
        self.out = pathlib.Path(args.out)
        self.presets = json.loads(pathlib.Path(args.presets).read_text())
        self.replacements = [r.split("=", 1) for r in args.replace]
        self.logo = None
        if args.logo:
            data = pathlib.Path(args.logo).read_bytes()
            mime = "image/svg+xml" if args.logo.endswith(".svg") else "image/png"
            self.logo = f"data:{mime};base64,{base64.b64encode(data).decode()}"

    # -- helpers -----------------------------------------------------------

    def clean(self, target: Page | Frame) -> None:
        target.evaluate(CLEAN, [self.replacements, self.logo, self.args.hide])

    def clean_all(self, page: Page) -> None:
        for frame in page.frames:
            if frame.url.startswith(self.base):
                self.clean(frame)

    def check(self, page: Page, name: str) -> None:
        """Refuse a picture that shows a text given with --forbid."""
        for frame in page.frames:
            text = frame.evaluate("() => document.body ? document.body.innerText : ''")
            for word in self.args.forbid:
                if word.lower() in text.lower():
                    raise SystemExit(f"{name}: the page shows {word!r} (--forbid); nothing written")

    def save(self, page: Page, name: str, clip: dict | None = None, element=None) -> None:
        self.clean_all(page)
        page.wait_for_timeout(400)
        self.check(page, name)
        path = self.out / f"{name}.png"
        if element is not None:
            element.screenshot(path=path)
        else:
            page.screenshot(path=path, clip=clip)
        print("  wrote", path)

    def themed(self, path: str, preset: str | None, mode: str = "light",
               width: int = 1440, height: int = 900) -> tuple[Page, Frame]:
        """A visitor page shown in a ready-made set (None: the published look)."""
        page = self.ctx.new_page()
        page.set_viewport_size({"width": width, "height": height})
        page.goto(self.base + HARNESS_PATH)
        theme = self.presets[preset] if preset else None
        page.evaluate("([t, m]) => { window.__theme = t; window.__mode = m; }", [theme, mode])
        page.evaluate("(p) => { document.getElementById('f').src = p; }", path)
        frame = self.wait_frame(page)
        return page, frame

    def wait_frame(self, page: Page) -> Frame:
        page.wait_for_function("() => { const f = document.getElementById('f'); "
                               "return f && f.contentDocument && f.contentDocument.readyState === 'complete'; }")
        frame = next(f for f in page.frames if f != page.main_frame)
        frame.wait_for_load_state("networkidle")
        frame.wait_for_timeout(2500)
        self.clean(frame)
        return frame

    # -- visitor pages -----------------------------------------------------

    def home(self) -> None:
        page, _ = self.themed("/home", "university")
        self.save(page, "home-university")
        page.close()

    def home_dark(self) -> None:
        page, _ = self.themed("/home", "university", mode="dark")
        self.save(page, "home-university-dark")
        page.close()

    def presets_gallery(self) -> None:
        """One home page per ready-made set, for the collage in the docs."""
        target = self.out / "presets"
        target.mkdir(exist_ok=True)
        for pid in self.presets:
            page, _ = self.themed("/home", pid, width=1280, height=800)
            self.clean_all(page)
            self.check(page, pid)
            page.screenshot(path=target / f"{pid}.png")
            print("  wrote", target / f"{pid}.png")
            page.close()

    def search(self) -> None:
        page, frame = self.themed(self.args.gallery, "gallery")
        # filters sit above the results in this layout: scroll to the pictures
        frame.evaluate("() => { const h = [...document.querySelectorAll('h1, h2')]"
                       ".find((e) => /results/i.test(e.textContent)); if (h) h.scrollIntoView(); }")
        frame.wait_for_timeout(1500)
        self.save(page, "search-gallery")
        page.close()
        page, _ = self.themed("/search?query=dengue", "library")
        self.save(page, "search-library")
        page.close()

    def item(self) -> None:
        page, _ = self.themed(self.args.item, "journal")
        self.save(page, "item-journal")
        page.close()

    def cite(self) -> None:
        page, frame = self.themed(self.args.item, "university")
        frame.locator("ds-iplweb-citation-button button").first.click()
        frame.wait_for_selector("ds-iplweb-citation-dialog, .modal-dialog")
        frame.wait_for_timeout(1500)
        self.save(page, "cite")
        page.close()

    def share(self) -> None:
        page, frame = self.themed(self.args.item, "nordic")
        frame.locator("ds-iplweb-share-button button").first.click()
        frame.wait_for_timeout(800)
        self.save(page, "share")
        page.close()

    def follow(self) -> None:
        page, frame = self.themed(self.args.collection, "modern")
        frame.locator("ds-iplweb-follow-button button").first.click()
        frame.wait_for_timeout(800)
        self.save(page, "follow")
        page.close()

    def quick_search(self) -> None:
        page, frame = self.themed("/home", "library")
        frame.locator("ds-iplweb-quick-search-trigger button").first.click()
        frame.wait_for_timeout(500)
        page.keyboard.type("dengue", delay=60)
        frame.wait_for_timeout(2500)
        self.save(page, "quick-search")
        page.close()

    def news(self) -> None:
        page, _ = self.themed("/news", "editorial")
        self.save(page, "news")
        page.close()

    def statistics(self) -> None:
        page, _ = self.themed("/statistics", "night", mode="dark")
        self.save(page, "statistics-dark")
        page.close()

    def mobile(self) -> None:
        page, _ = self.themed("/home", "modern", width=390, height=844)
        self.save(page, "mobile-modern")
        page.close()

    # -- designer ----------------------------------------------------------

    def designer_page(self, width: int = 1600, height: int = 950) -> Page:
        if self.admin is None:
            raise SystemExit("the designer needs --admin-email and --admin-password-file")
        page = self.admin.new_page()
        page.set_viewport_size({"width": width, "height": height})
        page.goto(self.base + "/admin/appearance")
        page.wait_for_selector(".ap-rail-item")
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(2500)
        return page

    def step(self, page: Page, label: str) -> None:
        page.locator(".ap-rail-item", has_text=label).first.click()
        page.wait_for_timeout(2500)

    def pick(self, page: Page, text: str) -> None:
        page.locator(".ap-panel").get_by_text(text, exact=True).first.click()
        page.wait_for_timeout(2500)

    def preview(self, page: Page, path: str) -> None:
        """Show another page in the designer's preview frame."""
        page.evaluate("(p) => { document.querySelector('.ap-designer iframe').src = p; }", path)
        page.wait_for_timeout(1000)
        frame = next(f for f in page.frames if f != page.main_frame)
        frame.wait_for_load_state("networkidle")
        page.wait_for_timeout(2500)

    def designer(self) -> None:
        page = self.designer_page()
        self.pick(page, "University")
        self.save(page, "designer-sets")
        self.step(page, "Page layout")
        self.save(page, "designer-layout")
        self.step(page, "Results pages")
        self.pick(page, "Cards")
        self.preview(page, self.args.search)
        self.save(page, "designer-results")
        self.step(page, "Item page")
        self.preview(page, self.args.item)
        self.save(page, "designer-item")
        self.step(page, "Colour scheme")
        self.pick(page, "Library green")
        self.preview(page, "/home")
        self.save(page, "designer-colours")
        self.step(page, "Fonts")
        self.save(page, "designer-fonts")
        self.step(page, "Custom CSS")
        page.locator(".cm-content").first.click()
        page.keyboard.type("/* larger titles on the home page */\n"
                           "ds-home-page h2 {\nletter-spacing: 0.02em;\ntext-transform: uppercase;\n", delay=5)
        page.wait_for_timeout(2500)
        self.save(page, "designer-css")
        self.step(page, "History")
        self.save(page, "designer-history")
        self.step(page, "Admin panel")
        self.save(page, "designer-admin-panel")
        page.close()

    def designer_mobile(self) -> None:
        page = self.designer_page()
        self.pick(page, "Scandinavian")
        page.locator(".ap-devices button").nth(2).click()
        page.wait_for_timeout(3000)
        self.save(page, "designer-mobile")
        page.locator(".ap-devices button").nth(0).click()
        page.locator(".ap-devices").nth(1).locator("button").nth(1).click()
        page.wait_for_timeout(3000)
        self.save(page, "designer-dark")
        page.close()


SHOTS: dict[str, Callable[[Shooter], None]] = {
    "home": Shooter.home,
    "home-dark": Shooter.home_dark,
    "presets": Shooter.presets_gallery,
    "search": Shooter.search,
    "item": Shooter.item,
    "cite": Shooter.cite,
    "share": Shooter.share,
    "follow": Shooter.follow,
    "quick-search": Shooter.quick_search,
    "news": Shooter.news,
    "statistics": Shooter.statistics,
    "mobile": Shooter.mobile,
    "designer": Shooter.designer,
    "designer-mobile": Shooter.designer_mobile,
}


def read_only(base: str) -> Callable[[Route], None]:
    """Refuse every request that could change the site, except logging in."""
    host = urlsplit(base).netloc

    def handler(route: Route) -> None:
        req = route.request
        parts = urlsplit(req.url)
        if (parts.netloc == host and req.method not in ("GET", "HEAD", "OPTIONS")
                and parts.path != "/server/api/authn/login"):
            print(f"  refused {req.method} {parts.path}", file=sys.stderr)
            route.abort()
            return
        route.continue_()
    return handler


def new_context(browser, args) -> BrowserContext:
    ctx = browser.new_context(viewport={"width": 1440, "height": 900}, user_agent=USER_AGENT,
                              device_scale_factor=args.scale, locale="en-US")
    ctx.add_cookies([{"name": "dsLanguage", "value": args.language, "url": args.base}])
    ctx.route("**/*", read_only(args.base))
    ctx.route(args.base.rstrip("/") + HARNESS_PATH,
              lambda r: r.fulfill(status=200, content_type="text/html", body=HARNESS))
    return ctx


def log_in(ctx: BrowserContext, args) -> None:
    page = ctx.new_page()
    page.goto(args.base.rstrip("/") + "/login")
    page.wait_for_selector("input[type=password]")
    page.fill("input[type=email]", args.admin_email)
    page.fill("input[type=password]", pathlib.Path(args.admin_password_file).expanduser().read_text().strip())
    page.keyboard.press("Enter")
    page.wait_for_url(lambda u: "/login" not in u)
    page.wait_for_timeout(2000)
    if "/end-user-agreement" in page.url:
        raise SystemExit("accept the end user agreement for this account once, by hand")
    page.close()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("base", help="site address, e.g. https://repo.example.org")
    ap.add_argument("--out", default="docs/img")
    ap.add_argument("--presets", default="presets.json")
    ap.add_argument("--item", default="/handle/123456789/84", help="path of an item page")
    ap.add_argument("--collection", default="/handle/123456789/2", help="path of a collection page")
    ap.add_argument("--search", default="/search?query=dengue", help="search shown in the designer")
    ap.add_argument("--gallery", default="/search?query=dengue", help="search shown as a picture gallery")
    ap.add_argument("--language", default="en")
    ap.add_argument("--scale", type=float, default=1)
    ap.add_argument("--admin-email")
    ap.add_argument("--admin-password-file")
    ap.add_argument("--logo")
    ap.add_argument("--replace", action="append", default=[], metavar="OLD=NEW")
    ap.add_argument("--hide", action="append", default=[], metavar="TEXT",
                    help="remove list entries that show this text (test items), in the browser only")
    ap.add_argument("--forbid", action="append", default=[], metavar="TEXT",
                    help="refuse pictures of pages that show this text (private test data)")
    ap.add_argument("--only")
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args()
    if args.list:
        print("\n".join(SHOTS))
        return 0
    names = args.only.split(",") if args.only else list(SHOTS)
    unknown = [n for n in names if n not in SHOTS]
    if unknown:
        print("unknown:", ", ".join(unknown), file=sys.stderr)
        return 2
    pathlib.Path(args.out).mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = new_context(browser, args)
        admin = None
        if args.admin_email and args.admin_password_file:
            admin = new_context(browser, args)
            log_in(admin, args)
        shooter = Shooter(args, ctx, admin)
        for name in names:
            print(name)
            SHOTS[name](shooter)
        browser.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
