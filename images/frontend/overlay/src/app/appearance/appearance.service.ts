// dspace-iplweb appearance: applies the published theme (Site field
// dspace.cms.theme) to the document, on the server (so the HTML is rendered
// with it, no flash) and in the browser. Documentation: docs/appearance.md.
//
//   <style id="ap-theme">        variables, variant CSS, custom CSS
//   <link data-ap-font>          bundled fonts in use
//   <html data-ap-* data-bs-theme>  variant switches; data-bs-theme is the
//                                   light/dark mode shown (both are in the CSS)
//   <script id="ap-scheme">      sets data-bs-theme before the first paint from
//                                   the visitor's cookie or device setting
//
// Light/dark switch: the visitor's choice is the dsColorScheme cookie
// (light|dark, a year), read on the server, so the HTML comes in the right
// mode; without it the theme's default applies ('system' = the device's
// prefers-color-scheme, settled by the inline script before the first paint).
//
// Inside the designer's preview frame (/admin/appearance) the draft posted by
// the designer is shown instead. ?appearance=safe disables the theme for the
// browser tab (?appearance=on enables it again).
import {
  DOCUMENT,
  isPlatformBrowser,
  PlatformLocation,
} from '@angular/common';
import {
  inject,
  Injectable,
  makeStateKey,
  PLATFORM_ID,
  signal,
  TransferState,
} from '@angular/core';
import {
  NavigationEnd,
  Router,
} from '@angular/router';
import { CookieService } from '@dspace/core/cookies/cookie.service';
import { SiteDataService } from '@dspace/core/data/site-data.service';
import {
  filter,
  take,
} from 'rxjs';

import { defaultScheme } from './engine/palette';
import {
  renderTheme,
  THEME_ATTRS,
} from './engine/render';
import {
  Mode,
  Theme,
} from './engine/theme.model';
import {
  parseThemeJson,
  validateTheme,
} from './engine/validate';

export const THEME_FIELD = 'dspace.cms.theme';
const STYLE_ID = 'ap-theme';
const FRAME_STYLE_ID = 'ap-frame';
const SCRIPT_ID = 'ap-scheme';
export const SCHEME_COOKIE = 'dsColorScheme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * Runs in <head> before the body is parsed (no flash of the wrong mode, also
 * for pages from the server-side cache): visitor's cookie when the switch is
 * on, else the default, 'system' meaning the device setting.
 */
const SCHEME_SCRIPT = `(function(){var d=document.documentElement,s=d.getAttribute('data-ap-scheme');if(!s)return;` +
  `var m=d.hasAttribute('data-ap-toggle')&&/(?:^|;\\s*)${SCHEME_COOKIE}=(light|dark)(?:;|$)/.exec(document.cookie);` +
  `d.setAttribute('data-bs-theme',m?m[1]:s==='system'?(window.matchMedia&&matchMedia('${DARK_QUERY}').matches?'dark':'light'):s);})();`;
const SAFE_KEY = 'dspace-appearance-safe';
const SEED_KEY = makeStateKey<string>('dspace-appearance-seed');

/** Messages between the designer page and its preview frame (same origin only). */
export interface PreviewMessage {
  type: 'ap-preview' | 'ap-frame-ready' | 'ap-frame-url';
  theme?: unknown;
  /** mode the designer previews (light or dark), whatever the visitor cookie says */
  mode?: Mode;
  /** show the admin sidebar in the frame (the designer's admin sidebar step) */
  admin?: boolean;
  url?: string;
}

@Injectable({ providedIn: 'root' })
export class AppearanceService {
  private readonly doc = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly location = inject(PlatformLocation);
  private readonly router = inject(Router);
  private readonly siteService = inject(SiteDataService);
  private readonly transferState = inject(TransferState);
  private readonly cookies = inject(CookieService);

  private started = false;
  /** published theme JSON (or the site/ seed when nothing is published) */
  private publishedJson: string | null = null;
  /** draft shown in the designer's preview frame */
  private preview: Theme | null = null;
  /** mode forced by the designer's preview */
  private previewMode: Mode | null = null;
  /** theme in the document, for the light/dark switch */
  private current: Theme | null = null;
  private mediaListener: ((e: MediaQueryListEvent) => void) | null = null;
  /** light/dark mode shown */
  readonly mode = signal<Mode>('light');
  /** whether this document is the designer's preview frame */
  readonly isPreviewFrame: boolean;
  readonly safeMode: boolean;

  constructor() {
    this.isPreviewFrame = this.detectPreviewFrame();
    this.safeMode = this.detectSafeMode();
    // In the browser the server-rendered page (and its inline script) already chose.
    if (this.doc.documentElement.getAttribute('data-bs-theme') === 'dark') {
      this.mode.set('dark');
    }
  }

  /** Visitor's light/dark switch: show the other mode and remember it (cookie). */
  toggleMode(): void {
    const theme = this.current;
    if (!theme || !theme.scheme.toggle) {
      return;
    }
    const next: Mode = this.mode() === 'dark' ? 'light' : 'dark';
    this.cookies.set(SCHEME_COOKIE, next, { expires: 365, path: '/', sameSite: 'Lax' });
    this.showMode(next);
  }

  private showMode(mode: Mode): void {
    this.doc.documentElement.setAttribute('data-bs-theme', mode);
    this.mode.set(mode);
  }

  /** Mode for a theme: designer preview, visitor's choice, default, device setting. */
  private resolveMode(theme: Theme): Mode {
    if (this.previewMode) {
      return this.previewMode;
    }
    const choice: unknown = theme.scheme.toggle ? this.cookies.get(SCHEME_COOKIE) : undefined;
    if (choice === 'light' || choice === 'dark') {
      return choice;
    }
    const def = defaultScheme(theme);
    if (def !== 'system') {
      return def;
    }
    const win = isPlatformBrowser(this.platformId) ? this.doc.defaultView : null;
    // On the server the device is unknown: the inline script settles it.
    return win?.matchMedia ? (win.matchMedia(DARK_QUERY).matches ? 'dark' : 'light') : theme.mode;
  }

  /** While the device decides, follow its changes (until the visitor chooses). */
  private followDevice(theme: Theme | null): void {
    const win = isPlatformBrowser(this.platformId) ? this.doc.defaultView : null;
    const query = win?.matchMedia ? win.matchMedia(DARK_QUERY) : null;
    if (!query) {
      return;
    }
    if (this.mediaListener) {
      query.removeEventListener('change', this.mediaListener);
      this.mediaListener = null;
    }
    if (theme && defaultScheme(theme) === 'system') {
      this.mediaListener = () => {
        if (this.current) {
          this.showMode(this.resolveMode(this.current));
        }
      };
      query.addEventListener('change', this.mediaListener);
    }
  }

  /** Called once at application start (provideAppearance). */
  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    if (this.safeMode) {
      this.apply(null);
      this.doc.documentElement.setAttribute('data-ap-safe', '');
      return;
    }
    if (this.isPreviewFrame) {
      this.connectToDesigner();
    }
    // After the first navigation DSpace's own initialisation (REST, store
    // rehydration) is done; on the server this is still before the page is
    // serialised, so the theme ends up in the HTML.
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd), take(1)).subscribe(() => {
      this.siteService.find().subscribe((site) => {
        this.publishedJson = site?.firstMetadataValue(THEME_FIELD) || this.seedJson();
        if (!this.preview) {
          this.applyJson(this.publishedJson);
        }
      });
    });
  }

  /** The published theme as stored (for the designer). */
  get published(): string | null {
    return this.publishedJson;
  }

  /** Apply theme JSON after a publish (the Site object is reloaded only on the next page load). */
  setPublished(json: string | null): void {
    this.publishedJson = json;
    if (!this.preview && !this.safeMode) {
      this.applyJson(json);
    }
  }

  /** Theme JSON from site/appearance/theme.json, read by the SSR server at start. */
  seedJson(): string | null {
    if (isPlatformBrowser(this.platformId)) {
      return this.transferState.get(SEED_KEY, null);
    }
    const seed = (globalThis as { __dspaceAppearanceSeed?: string }).__dspaceAppearanceSeed ?? null;
    if (seed) {
      this.transferState.set(SEED_KEY, seed);
    }
    return seed;
  }

  private applyJson(json: string | null): void {
    const { theme, errors } = parseThemeJson(json);
    if (errors.length) {
      console.warn(`appearance: problems in the published theme: ${errors.join('; ')}`);
    }
    this.apply(theme);
  }

  /** Write the theme into the document; null removes it (upstream look). */
  apply(theme: Theme | null): void {
    const doc = this.doc;
    const root = doc.documentElement;
    for (const attr of THEME_ATTRS) {
      root.removeAttribute(attr);
    }
    doc.querySelectorAll('link[data-ap-font]').forEach((el) => el.remove());
    let style = doc.getElementById(STYLE_ID);
    this.current = null;
    this.followDevice(null);
    if (!theme) {
      style?.remove();
      doc.getElementById(SCRIPT_ID)?.remove();
      this.mode.set('light');
      return;
    }
    let rendered: ReturnType<typeof renderTheme>;
    try {
      rendered = renderTheme(theme);
    } catch (e) {
      // A bug in a variant must not take the site down: log it with its stack
      // and keep the upstream look.
      console.error('appearance: rendering the theme failed, theme not applied', e);
      style?.remove();
      return;
    }
    // rendered.warnings (contrast, rejected custom CSS) are shown in the designer.
    for (const href of rendered.fontLinks) {
      const link = doc.createElement('link');
      link.setAttribute('rel', 'stylesheet');
      link.setAttribute('href', href);
      link.setAttribute('data-ap-font', '');
      doc.head.appendChild(link);
    }
    if (!style) {
      style = doc.createElement('style');
      style.id = STYLE_ID;
    }
    style.textContent = rendered.css;
    // Last in <head>, after the theme stylesheet (specificity does the rest).
    doc.head.appendChild(style);
    for (const [name, value] of Object.entries(rendered.attrs)) {
      root.setAttribute(name, value);
    }
    if (!doc.getElementById(SCRIPT_ID)) {
      const script = doc.createElement('script');
      script.id = SCRIPT_ID;
      script.textContent = SCHEME_SCRIPT;
      doc.head.appendChild(script);
    }
    this.current = theme;
    this.showMode(this.resolveMode(theme));
    this.followDevice(theme);
  }

  private detectSafeMode(): boolean {
    const param = new URLSearchParams(this.location.search || '').get('appearance');
    if (!isPlatformBrowser(this.platformId)) {
      return param === 'safe';
    }
    const storage = this.doc.defaultView?.sessionStorage;
    if (param === 'safe') {
      storage?.setItem(SAFE_KEY, '1');
    } else if (param === 'on') {
      storage?.removeItem(SAFE_KEY);
    }
    return storage?.getItem(SAFE_KEY) === '1';
  }

  private detectPreviewFrame(): boolean {
    if (!isPlatformBrowser(this.platformId)) {
      return false;
    }
    const win = this.doc.defaultView;
    if (!win || win.parent === win) {
      return false;
    }
    try {
      return win.parent.location.origin === win.location.origin &&
        /\/admin\/appearance(\/|$|\?)/.test(win.parent.location.pathname);
    } catch (e) {
      if (e instanceof DOMException) {
        return false; // framed by another site: not our designer
      }
      throw e;
    }
  }

  private connectToDesigner(): void {
    const win = this.doc.defaultView;
    const origin = win.location.origin;
    const frameStyle = this.doc.createElement('style');
    frameStyle.id = FRAME_STYLE_ID;
    // The preview shows the site as visitors see it: no admin sidebar.
    // (except in the designer's admin sidebar step: html[data-ap-frame-admin])
    frameStyle.textContent = 'html:not([data-ap-frame-admin]) ds-admin-sidebar { display: none !important; } ' +
      'html:not([data-ap-frame-admin]) .outer-wrapper { padding-left: 0 !important; }';
    this.doc.head.appendChild(frameStyle);
    win.addEventListener('message', (event: MessageEvent<PreviewMessage>) => {
      if (event.origin !== origin || event.source !== win.parent || event.data?.type !== 'ap-preview') {
        return;
      }
      this.preview = event.data.theme ? validateTheme(event.data.theme).theme : null;
      this.previewMode = event.data.mode === 'light' || event.data.mode === 'dark' ? event.data.mode : null;
      this.doc.documentElement.toggleAttribute('data-ap-frame-admin', event.data.admin === true);
      if (this.preview) {
        this.apply(this.preview);
      } else {
        this.applyJson(this.publishedJson);
      }
    });
    const post = (message: PreviewMessage) => win.parent.postMessage(message, origin);
    post({ type: 'ap-frame-ready' });
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe((e: NavigationEnd) => {
      post({ type: 'ap-frame-url', url: e.urlAfterRedirects });
    });
  }
}
