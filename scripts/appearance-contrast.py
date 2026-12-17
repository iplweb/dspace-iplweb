#!/usr/bin/env python3
"""Check text contrast on a running DSpace frontend, in light and dark mode.

For every visible text element on each page it computes the colour that is
really painted behind the text (background colours and Bootstrap's
``box-shadow: inset 0 0 0 9999px`` table backgrounds, alpha-composited up the
tree) and the WCAG contrast ratio against the text colour. Pages are opened
once per mode, chosen with the visitor's ``dsColorScheme`` cookie (the theme
must have the light/dark switch on for the cookie to count; the mode that was
really shown is printed).

Needs Playwright for Python (``pip install playwright && playwright install
chromium``)::

    python3 scripts/appearance-contrast.py http://localhost:8088 /statistics /home

With no paths it checks the home page, the site statistics page and the
statistics of the first item found. ``--login EMAIL`` logs in first (password
in the ``CONTRAST_PASSWORD`` environment variable), for pages such as
``/profile``. Exit status 1 when any text is below
4.5:1 (3:1 for large text), 2 on usage errors.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

MODES = ("light", "dark")
COOKIE = "dsColorScheme"
# Headless Chrome's own user agent gets DSpace's bot cache (stale pages).
USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

# Runs in the page: list text elements with their colour, the colour painted
# behind them and the contrast ratio.
PROBE = r"""
() => {
  const parse = (s) => {
    const m = s && s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  };
  const over = (top, under) => {
    const a = top[3];
    return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1);
  };
  // the layers one element paints behind its text, bottom first
  const layers = (el) => {
    const cs = getComputedStyle(el);
    const out = [];
    const bg = parse(cs.backgroundColor);
    if (bg && bg[3] > 0) out.push(bg);
    for (const part of cs.boxShadow.split(/,(?![^(]*\))/)) {
      if (!/inset/.test(part) || !/\b\d{3,}px/.test(part)) continue;
      const c = parse(part);
      if (c && c[3] > 0) out.push(c);
    }
    return { out, image: cs.backgroundImage !== 'none' };
  };
  const behind = (el) => {
    const chain = [];
    let image = false;
    let base = null;
    for (let e = el; e; e = e.parentElement) {
      const l = layers(e);
      chain.push(l.out);
      if (l.image) image = true;
      if (l.out.some((c) => c[3] >= 1)) { base = e; break; }
    }
    // a picture between the text and its opaque background (banner photo)
    const r = el.getBoundingClientRect();
    for (const e of document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)) {
      if (e === base) break;
      if (/^(IMG|VIDEO|CANVAS|PICTURE|SVG)$/i.test(e.tagName) && !el.contains(e)) image = true;
    }
    let colour = [255, 255, 255, 1];
    for (const list of chain.reverse()) for (const c of list) colour = over(c, colour);
    return { colour, image };
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const rows = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || !n.textContent.trim()) continue;
    seen.add(el);
    if (el.closest('.klaro, script, style, noscript, [aria-hidden="true"], .sr-only, .visually-hidden')) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible' || +cs.opacity === 0 || !el.getClientRects().length) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const fg = parse(cs.color);
    const b = behind(el);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
    rows.push({
      text: n.textContent.trim().slice(0, 40),
      tag: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''),
      color: cs.color,
      background: 'rgb(' + b.colour.slice(0, 3).map(Math.round).join(', ') + ')',
      ratio: Math.round(ratio(over(fg, b.colour), b.colour) * 100) / 100,
      min: large ? 3 : 4.5,
      image: b.image,
    });
  }
  // Angular: data-bs-theme; dspace-plain: data-scheme when chosen, else the system's
  const root = document.documentElement;
  const mode = root.getAttribute('data-bs-theme') || root.dataset.scheme
    || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  return { mode, rows };
}
"""


def first_item(site: str) -> str | None:
    """The UUID of an item to open its statistics, or None if there is none."""
    url = f"{site}/server/api/discover/search/objects?dsoType=ITEM&size=1"
    try:
        with urllib.request.urlopen(url, timeout=30) as response:
            data = json.load(response)
    except (urllib.error.URLError, json.JSONDecodeError) as exc:
        print(f"no item for the statistics page: {exc}", file=sys.stderr)
        return None
    objects = (
        data.get("_embedded", {})
        .get("searchResult", {})
        .get("_embedded", {})
        .get("objects", [])
    )
    if not objects:
        return None
    return objects[0]["_embedded"]["indexableObject"]["uuid"]


def login(page, site: str, email: str, password: str) -> bool:
    """Log in through the UI's login page (Angular or dspace-plain); True once logged in."""
    try:
        page.goto(site + "/login", wait_until="networkidle", timeout=90000)
        if not page.locator("form.form-login").count():
            # dspace-plain: a plain form, the session in an HttpOnly cookie
            page.locator('input[name="email"]:visible').first.fill(email)
            page.locator('input[name="password"]:visible').first.fill(password)
            page.locator('input[name="password"]:visible').first.press("Enter")
            page.wait_for_load_state("networkidle", timeout=60000)
            if not any(c["name"] == "plain_session" for c in page.context.cookies()):
                print("login failed: no plain_session cookie", file=sys.stderr)
                return False
            return True
        form = page.locator("form.form-login").first
        form.locator('input[formcontrolname="email"]').fill(email)
        form.locator('input[formcontrolname="password"]').fill(password)
        form.locator('button[type="submit"]').click()
        page.wait_for_function(
            "() => document.cookie.includes('dsAuthInfo=')", timeout=60000
        )
    except PlaywrightError as exc:
        print(f"login failed: {exc}", file=sys.stderr)
        return False
    return True


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("site", help="frontend base URL, e.g. http://localhost:8088")
    parser.add_argument(
        "paths", nargs="*", help="pages to check (default: home and statistics)"
    )
    parser.add_argument(
        "--modes", default=",".join(MODES), help="comma separated: light,dark"
    )
    parser.add_argument(
        "--screenshots",
        metavar="DIR",
        help="save a full-page screenshot of each page here",
    )
    parser.add_argument("--show", type=int, default=8, help="failures to list per page")
    parser.add_argument(
        "--login",
        metavar="EMAIL",
        help="log in first (password in CONTRAST_PASSWORD), e.g. to check /profile",
    )
    args = parser.parse_args()

    site = args.site.rstrip("/")
    paths = args.paths
    if not paths:
        paths = ["/home", "/statistics"]
        item = first_item(site)
        if item:
            paths.append(f"/statistics/items/{item}")
    modes = [m for m in args.modes.split(",") if m]
    password = os.environ.get("CONTRAST_PASSWORD", "")
    if args.login and not password:
        parser.error("--login needs the password in CONTRAST_PASSWORD")
    if any(m not in MODES for m in modes):
        parser.error("--modes takes light and/or dark")

    failed = 0
    host = urlsplit(site).hostname
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for mode in modes:
            context = browser.new_context(
                viewport={"width": 1280, "height": 900},
                user_agent=USER_AGENT,
                color_scheme=mode,  # dspace-plain follows the system's mode
            )
            context.add_cookies(
                [{"name": COOKIE, "value": mode, "domain": host, "path": "/"}]
            )
            page = context.new_page()
            if args.login and not login(page, site, args.login, password):
                print(f"FAIL login as {args.login} [{mode}]")
                failed += 1
                context.close()
                continue
            for path in paths:
                try:
                    page.goto(site + path, wait_until="networkidle", timeout=90000)
                except PlaywrightError as exc:
                    print(f"FAIL {path} [{mode}]: page did not load: {exc}")
                    failed += 1
                    continue
                page.wait_for_timeout(1000)
                result = page.evaluate(PROBE)
                bad = [
                    r
                    for r in result["rows"]
                    if r["ratio"] < r["min"] and not r["image"]
                ]
                over_images = sum(1 for r in result["rows"] if r["image"])
                shown = result["mode"]
                label = f"{path} [cookie {mode}, shown {shown}]"
                if args.screenshots:
                    name = (
                        path.strip("/").replace("/", "_") or "root"
                    ) + f"-{mode}.png"
                    page.screenshot(
                        path=f"{args.screenshots.rstrip('/')}/{name}", full_page=True
                    )
                if not bad:
                    worst = min(
                        (r["ratio"] for r in result["rows"] if not r["image"]),
                        default=0,
                    )
                    print(
                        f"ok   {label}: {len(result['rows'])} texts ({over_images} over pictures, not measured), lowest {worst}"
                    )
                    continue
                failed += 1
                print(
                    f"FAIL {label}: {len(bad)} of {len(result['rows'])} texts below the minimum"
                )
                for r in sorted(bad, key=lambda r: r["ratio"])[: args.show]:
                    print(
                        f"     {r['ratio']:>5} {r['tag']:<32} {r['color']} on {r['background']}  {r['text']!r}"
                    )
            context.close()
        browser.close()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
