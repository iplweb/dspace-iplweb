// dspace-iplweb appearance: server-side parts, registered in server.ts at
// build time (images/frontend/appearance/build.js):
//
//  - the seed theme: site/appearance/theme.json, validated once at start and
//    used while no theme is published (AppearanceService reads it on the server);
//  - POST <ui>/appearance-api/imitate {url}: proposes a theme from another
//    site's look, for DSpace site administrators only (checked with the
//    backend), SSRF-safe (ssrf.ts), rate limited.
import { readFileSync } from 'fs';

import type {
  Request,
  Response,
  Router,
} from 'express';

import { validateTheme } from '../app/appearance/engine/validate';
import {
  extractTheme,
  stylesheetLinks,
} from './extract';
import {
  FetchRefused,
  safeFetch,
} from './ssrf';

const SEED_FILE = process.env.APPEARANCE_SEED_FILE || '/site/appearance/theme.json';
const AUTH_COOKIE = 'dsAuthInfo';
const MAX_HTML = 1536 * 1024;
const MAX_CSS = 1024 * 1024;
const MAX_STYLESHEETS = 6;
const TIMEOUT_MS = 8000;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 20;

const log = (msg: string) => console.log(`appearance: ${msg}`);

/** Read and validate the seed theme; exposed to the SSR app through globalThis. */
export function loadSeedTheme(file = SEED_FILE): string | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      return null; // no seed theme: nothing to do
    }
    throw e;
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    if (e instanceof SyntaxError) {
      console.error(`appearance: ERROR: ${file} is not valid JSON, ignored: ${e.message}`);
      return null;
    }
    throw e;
  }
  const { theme, errors } = validateTheme(data);
  for (const err of errors) {
    console.error(`appearance: WARNING: ${file}: ${err}`);
  }
  log(`seed theme "${theme.name}" from ${file} (used while no theme is published)`);
  return JSON.stringify(theme);
}

function authToken(req: Request): string | null {
  const raw: unknown = (req as Request & { cookies?: Record<string, unknown> }).cookies?.[AUTH_COOKIE];
  if (!raw) return null;
  if (typeof raw === 'object') {
    return (raw as { accessToken?: string }).accessToken ?? null;
  }
  let text = String(raw);
  try {
    text = decodeURIComponent(text);
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
  }
  if (text.startsWith('j:')) text = text.slice(2); // cookie-parser JSON cookie
  try {
    const parsed = JSON.parse(text);
    return typeof parsed?.accessToken === 'string' ? parsed.accessToken : null;
  } catch (e) {
    if (e instanceof SyntaxError) return null;
    throw e;
  }
}

/** Whether the token belongs to a DSpace site administrator (asked to the backend). */
async function isSiteAdmin(restBaseUrl: string, token: string): Promise<boolean> {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const sitesRes = await fetch(`${restBaseUrl}/api/core/sites`, { headers });
  if (!sitesRes.ok) return false;
  const sites = await sitesRes.json() as { _embedded?: { sites?: { _links: { self: { href: string } } }[] } };
  const site = sites._embedded?.sites?.[0];
  if (!site) return false;
  const url = `${restBaseUrl}/api/authz/authorizations/search/object?uri=${encodeURIComponent(site._links.self.href)}` +
    '&feature=administratorOf';
  const res = await fetch(url, { headers });
  if (!res.ok) return false;
  const body = await res.json() as { _embedded?: { authorizations?: unknown[] } };
  return (body._embedded?.authorizations?.length ?? 0) > 0;
}

const hits = new Map<string, number[]>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 1000) {
    for (const [k, v] of hits) {
      if (!v.some((t) => now - t < RATE_WINDOW_MS)) hits.delete(k);
    }
  }
  return recent.length > RATE_MAX;
}

function networkMessage(e: unknown): string | null {
  if (e instanceof FetchRefused) return e.message;
  const code = (e as NodeJS.ErrnoException)?.code;
  if (code) return `cannot connect (${code})`;
  return null;
}

async function imitate(url: string) {
  const page = await safeFetch(url, { maxBytes: MAX_HTML, timeoutMs: TIMEOUT_MS, accept: 'text/html,application/xhtml+xml' });
  if (page.status >= 400) {
    throw new FetchRefused(`the site answered ${page.status}`);
  }
  if (!/html/i.test(page.contentType)) {
    throw new FetchRefused(`not an HTML page (${page.contentType || 'no content type'})`);
  }
  const css: string[] = [];
  const notes: string[] = [];
  for (const href of stylesheetLinks(page.body, page.url, MAX_STYLESHEETS)) {
    try {
      const res = await safeFetch(href, { maxBytes: MAX_CSS, timeoutMs: TIMEOUT_MS, accept: 'text/css,*/*;q=0.1' });
      if (res.status < 400) css.push(res.body);
    } catch (e) {
      const message = networkMessage(e);
      if (message === null) throw e;
      notes.push(`stylesheet ${href} skipped: ${message}`);
    }
  }
  const result = extractTheme(page.body, css, page.url);
  result.notes.push(...notes);
  return { url: page.url, ...result };
}

export function registerAppearance(router: Router, restBaseUrl: string): void {
  (globalThis as { __dspaceAppearanceSeed?: string | null }).__dspaceAppearanceSeed = loadSeedTheme();

  router.post('/appearance-api/imitate', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    // A custom header cannot be sent cross-site without CORS approval, so
    // this blocks forged requests from other sites' pages.
    if (req.get('x-requested-with') !== 'dspace-appearance') {
      res.status(400).json({ ok: false, error: 'missing X-Requested-With header' });
      return;
    }
    const origin = req.get('origin');
    if (origin) {
      let originHost = '';
      try {
        originHost = new URL(origin).host;
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
      }
      if (originHost !== req.get('host')) {
        res.status(403).json({ ok: false, error: 'cross-origin request refused' });
        return;
      }
    }
    const token = authToken(req);
    if (!token) {
      res.status(401).json({ ok: false, error: 'log in as an administrator' });
      return;
    }
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!url || url.length > 2000) {
      res.status(400).json({ ok: false, error: 'give the address of a page (http or https)' });
      return;
    }
    isSiteAdmin(restBaseUrl, token).then(async (admin) => {
      if (!admin) {
        res.status(403).json({ ok: false, error: 'only site administrators can do this' });
        return;
      }
      if (rateLimited(token.slice(-24) + req.ip)) {
        res.status(429).json({ ok: false, error: 'too many requests, try again in a few minutes' });
        return;
      }
      try {
        const result = await imitate(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
        log(`imitate ${result.url}: ${result.found.colors.length} colours, ${result.found.fonts.length} fonts`);
        res.json({ ok: true, ...result });
      } catch (e) {
        const message = networkMessage(e);
        if (message === null) throw e;
        res.status(422).json({ ok: false, error: message });
      }
    }).catch((e: unknown) => {
      // Unexpected failure (backend unreachable, bug): logged with its stack, reported as 500.
      console.error('appearance: imitate failed', e);
      if (!res.headersSent) {
        res.status(500).json({ ok: false, error: 'internal error, see the frontend log' });
      }
    });
  });
}
