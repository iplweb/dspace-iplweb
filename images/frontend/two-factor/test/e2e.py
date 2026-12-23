"""Two-factor login in the Angular interface, end to end: a real backend
(TWO_FACTOR_KEY set) and Chromium with a virtual security key (CDP WebAuthn).

    uv run --with playwright python images/frontend/two-factor/test/e2e.py \
        --site http://localhost:8088 --email a@example.org --password … \
        [--other b@example.org --other-password …] [--shots DIR]

The accounts must exist and be site administrators without the second step.
Turns the second step on, uses every way in, turns it off. With --other, that
account's second step is turned off by the first one.
"""

import argparse
import base64
import hashlib
import hmac
import re
import struct
import time

from playwright.sync_api import expect, sync_playwright


class Codes:
    """Codes not used yet; DSpace takes each time step once, at most one step ahead."""

    def __init__(self, secret):
        self.secret, self.last = secret, 0

    def next(self):
        while True:
            now = int(time.time()) // 30
            step = max(now - 1, self.last + 1)
            if step <= now + 1:
                self.last = step
                digest = hmac.new(base64.b32decode(self.secret), struct.pack(">Q", step), hashlib.sha1).digest()
                o = digest[-1] & 15
                return f"{(struct.unpack('>I', digest[o:o + 4])[0] & 0x7FFFFFFF) % 10**6:06d}"
            time.sleep(1)


def main():
    p = argparse.ArgumentParser()
    for name in ("--site", "--email", "--password"):
        p.add_argument(name, required=True)
    for name in ("--other", "--other-password", "--shots"):
        p.add_argument(name)
    p.add_argument("--verbose", action="store_true", help="print the addresses that answer 404")
    args = p.parse_args()
    settings = args.site + "/profile/two-factor"

    with sync_playwright() as pw:
        context = pw.chromium.launch().new_context(locale="pl-PL", viewport={"width": 1200, "height": 1000})
        page = context.new_page()
        page.set_default_timeout(20000)
        problems = []
        page.on("pageerror", lambda e: problems.append(str(e)))
        # refused requests are listed by address below: upstream's own 404s are not ours
        page.on("console", lambda m: problems.append(m.text)
                if m.type == "error" and not m.text.startswith("Failed to load resource") else None)
        page.on("response", lambda r: problems.append(f"{r.status} {r.url}")
                if r.status >= 400 and r.status != 422 and "two-factor" in r.url else None)
        if args.verbose:
            page.on("response", lambda r: print("    ", r.status, r.url) if r.status == 404 else None)
        cdp = context.new_cdp_session(page)
        cdp.send("WebAuthn.enable")
        cdp.send("WebAuthn.addVirtualAuthenticator", {"options": {
            "protocol": "ctap2", "transport": "usb", "hasResidentKey": False, "hasUserVerification": False,
            "automaticPresenceSimulation": True}})
        main_ = page.locator("main")

        def shot(name):
            if args.shots:
                page.screenshot(path=f"{args.shots}/{name}.png", full_page=True)

        def ok(what):
            print("ok  ", what, flush=True)

        def login(email, password, box=main_):
            box.locator("[data-test=email]").fill(email)
            box.locator("[data-test=password]").fill(password)
            box.locator("[data-test=login-button]").click()

        def fresh_login(email=args.email, password=args.password):
            context.clear_cookies()
            page.goto(args.site + "/login")
            login(email, password)

        def logged_in():
            expect(page.locator("[data-test=user-menu]").first).to_be_visible()
            if "/info/end-user-agreement" in page.url:
                page.check("#user-agreement-accept")
                page.click("button[type=submit]")
                page.wait_for_url(lambda url: "end-user-agreement" not in url)

        def send_code(code, box=main_):
            box.locator(".two-factor-form input").fill(code)
            box.locator(".two-factor-form button[type=submit]").click()

        def action(name):
            page.click(f"[data-action={name}]")

        def turn_app_on(password):
            page.goto(settings)
            action("app")
            page.fill("#two-factor-password", password)
            main_.locator("button[type=submit]").click()
            return Codes(page.inner_text(".two-factor-manual").replace(" ", ""))

        fresh_login()
        logged_in()
        page.goto(args.site + "/profile")
        card = page.locator("ds-iplweb-two-factor-card")
        expect(card).to_contain_text("jest wyłączone")
        card.scroll_into_view_if_needed()
        shot("ng-1-profil")
        card.locator("a").click()
        page.wait_for_url(settings)
        action("app")
        page.fill("#two-factor-password", "wrong")
        main_.locator("button[type=submit]").click()
        expect(main_.locator("[role=alert]")).to_contain_text("Hasło jest niepoprawne")
        codes = turn_app_on(args.password)
        shot("ng-2-qr")
        page.fill("#two-factor-first-code", "000000")
        main_.locator("button[type=submit]").click()
        expect(main_.locator("[role=alert]")).to_be_visible()
        page.fill("#two-factor-first-code", codes.next())
        main_.locator("button[type=submit]").click()
        recovery = page.locator(".two-factor-codes li")
        expect(recovery).to_have_count(10)
        recovery = recovery.all_inner_texts()
        shot("ng-3-kody")
        main_.locator("button").click()
        expect(main_).to_contain_text("Niewykorzystane kody: 10")
        ok("the app turned on in the profile, ten recovery codes")

        fresh_login()
        expect(main_.locator(".two-factor-form")).to_be_visible()
        assert not main_.locator("[role=alert]").count(), main_.inner_text()
        assert not main_.locator("[data-key=get]").count()
        shot("ng-4-kod")
        send_code("000000")
        expect(main_.locator("[role=alert]")).to_contain_text("nie został przyjęty")
        send_code(codes.next())
        logged_in()
        ok("login: password, a wrong code, a right code")

        page.goto(settings)
        action("key")
        send_code(codes.next())
        page.fill("#two-factor-name", "YubiKey testowy")
        shot("ng-5-dodawanie-klucza")
        page.click("[data-key=create]")
        expect(main_).to_contain_text("YubiKey testowy")
        shot("ng-6-wlaczone")
        fresh_login()
        expect(main_.locator("[data-key=get]")).to_be_visible()
        shot("ng-7-klucz")
        page.click("[data-key=get]")
        logged_in()
        ok("a security key added and used to log in")

        # the menu in the header, from a page the user comes back to
        context.clear_cookies()
        page.goto(args.site + "/community-list")
        page.click("[data-test=login-menu]")
        menu = page.locator("#loginDropdownMenu")
        login(args.email, args.password, menu)
        expect(menu.locator(".two-factor-form")).to_be_visible()
        shot("ng-8-menu")
        menu.locator(".two-factor-form input").click()
        send_code(recovery[0].lower(), menu)
        logged_in()
        assert page.url.startswith(args.site + "/community-list"), page.url
        ok("login in the header's menu with a recovery code, back on the same page")

        fresh_login()
        main_.locator("button", has_text="od nowa").click()
        expect(main_.locator("[data-test=email]")).to_be_visible()
        assert not main_.locator("[role=alert]").count()
        login(args.email, "wrong")
        expect(main_.locator("[role=alert]")).to_be_visible()
        assert not main_.locator(".two-factor-form").count()
        ok("starting again; a wrong password gives no second step")

        if args.other:
            fresh_login(args.other, args.other_password)
            logged_in()
            other = turn_app_on(args.other_password)
            page.fill("#two-factor-first-code", other.next())
            main_.locator("button[type=submit]").click()
            expect(page.locator(".two-factor-codes li")).to_have_count(10)
            fresh_login()
            page.click("[data-key=get]")
            logged_in()

            def open_account(email):
                page.goto(args.site + "/access-control/epeople")
                page.locator("tr", has_text=email).locator(".access-control-editEPersonButton").click()
                expect(page.locator("ds-eperson-form form")).to_be_visible()

            open_account(args.other)
            button = page.locator("[data-action=two-factor-reset]")
            expect(button).to_be_visible()
            shot("ng-9-administrator")
            button.click()
            shot("ng-10-potwierdzenie")
            page.click(".modal-footer .confirm")
            expect(button).to_have_count(0)
            open_account(args.email)
            page.wait_for_timeout(1500)
            expect(button).to_have_count(0)
            fresh_login(args.other, args.other_password)
            logged_in()
            ok("an administrator turned off the second step of another account, not of the own one")

        fresh_login()
        page.click("[data-key=get]")
        logged_in()
        page.goto(settings)
        action("off")
        page.click("[data-key=get]")
        expect(main_).to_contain_text("Logowanie dwuskładnikowe jest wyłączone")
        fresh_login()
        logged_in()
        ok("turned off with the key; the password alone is enough again")
        assert not problems, problems


if __name__ == "__main__":
    main()
