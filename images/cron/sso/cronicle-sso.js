// Login bridge between DSpace and the Cronicle panel at <site>/cronicle/.
//
// Only DSpace administrators get in. The browser already holds a session of
// the web interface (FRONTEND, docs/frontend.md):
//  - Angular: cookie "dsAuthInfo" (URL-encoded JSON {accessToken, expires});
//    this service checks that token with the DSpace REST API (authn/status and
//    the "administratorOf" feature on the Site object);
//  - dspace-plain: cookie "plain_session", an opaque id of a session that plain
//    keeps in its own memory together with the DSpace token. This service
//    sends that cookie alone to plain's session-info endpoint inside the
//    stack's network (PLAIN_SESSION_URL, http://plain:4000/_iplweb/session-info),
//    which runs the same two DSpace checks with the session's token and
//    answers with the user and siteAdmin, never with the token.
// Then it issues its own signed, HttpOnly cookie for /cronicle, valid
// CRON_SSO_SESSION_HOURS. DSpace tokens last only 30 minutes and are
// refreshed by the UI only while it is open, so the panel cannot depend on
// them after the login.
//
// Endpoints (Caddy routes <site>/cronicle/_auth/* here):
//   GET /cronicle/_auth/check   Caddy forward_auth for every other /cronicle/ request:
//                               200 = let through, 302 = go to login (pages), 401 (API)
//   GET /cronicle/_auth/login   ?next=/cronicle/...  checks the DSpace session, sets the
//                               cookie and redirects; otherwise a page with a link to
//                               the DSpace login, refreshing itself until logged in
//   GET /cronicle/_auth/user    Cronicle's external_user_api (called by Cronicle itself
//                               with the browser's cookies): who is logged in
//   GET /cronicle/_auth/logout  removes the cookie
//
// No dependencies beyond Node itself. Tests: node --test images/cron/sso/test/
'use strict';
const crypto = require('crypto');
const http = require('http');

const PORT = Number(process.env.CRON_SSO_PORT || 8090);
const REST = (process.env.DSPACE_REST_URL || 'http://backend:8080/server').replace(/\/$/, '');
// plain's session-info endpoint (contrib/plugins/iplweb-session-info); empty = Angular only
const PLAIN_SESSION_URL = process.env.PLAIN_SESSION_URL || '';
const PUBLIC_URL = (process.env.DSPACE_PUBLIC_URL || '').replace(/\/$/, '');
const BASE = '/cronicle';
const AUTH = `${BASE}/_auth`;
const COOKIE = 'cronicle_sso';
const SESSION_HOURS = Number(process.env.CRON_SSO_SESSION_HOURS || 1);
const SECURE = PUBLIC_URL.startsWith('https://');
const SECRET = crypto.createHmac('sha256', process.env.CRON_SSO_SECRET || process.env.CRON_SECRET_KEY || '')
  .update('cronicle-sso').digest();

if (require.main === module && !process.env.CRON_SSO_SECRET && !process.env.CRON_SECRET_KEY) {
  console.error('cronicle-sso: CRON_SECRET_KEY (or CRON_SSO_SECRET) must be set');
  process.exit(1);
}

const log = (...args) => console.log(new Date().toISOString(), ...args);

// ------------------------------------------------------------------ cookies

function parseCookies(header) {
  const out = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function sign(payload) {
  return crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}

function makeSession(user) {
  const payload = Buffer.from(JSON.stringify({ ...user, exp: Date.now() + SESSION_HOURS * 3600e3 }))
    .toString('base64url');
  return `${payload}.${sign(payload)}`;
}

/** The user in a valid session cookie, or null. */
function readSession(cookieHeader) {
  const value = parseCookies(cookieHeader)[COOKIE];
  if (!value) return null;
  const [payload, mac] = value.split('.');
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch (e) {
    if (e instanceof SyntaxError) return null;
    throw e;
  }
  return data && data.exp > Date.now() ? data : null;
}

function sessionCookie(value, maxAge) {
  return `${COOKIE}=${value}; Path=${BASE}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax` + (SECURE ? '; Secure' : '');
}

/** The JWT from the DSpace UI's dsAuthInfo cookie, or null. */
function dspaceToken(cookieHeader) {
  const raw = parseCookies(cookieHeader).dsAuthInfo;
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(decodeURIComponent(raw));
  } catch (e) {
    if (e instanceof SyntaxError || e instanceof URIError) return null;
    throw e;
  }
  const token = typeof data === 'object' && data ? data.accessToken : data;
  if (typeof token !== 'string') return null;
  const jwt = token.replace(/^Bearer\s+/, '').trim();
  return jwt.split('.').length === 3 ? jwt : null;
}

/**
 * The id in plain's "plain_session" cookie, or null: base64url as plain makes
 * it, with "w<N>." in front when plain runs several workers.
 */
function plainSession(cookieHeader) {
  const id = parseCookies(cookieHeader).plain_session;
  return typeof id === 'string' && /^(w\d{1,3}\.)?[A-Za-z0-9_-]{20,128}$/.test(id) ? id : null;
}

// ------------------------------------------------------------------- DSpace

class DSpaceError extends Error {}

async function rest(path, token) {
  let resp;
  try {
    resp = await fetch(`${REST}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    throw new DSpaceError(`DSpace REST API unreachable: ${e.message}`);
  }
  if (resp.status === 401 || resp.status === 403) return null;
  if (!resp.ok) throw new DSpaceError(`DSpace REST API ${path}: HTTP ${resp.status}`);
  return resp.json();
}

/**
 * Check a DSpace token. Returns {user, admin} or null when the token is not
 * valid (expired, logged out). Throws DSpaceError when DSpace cannot answer.
 */
async function checkDSpace(token) {
  const status = await rest('/api/authn/status?embed=eperson', token);
  if (!status || !status.authenticated) return null;
  const ep = status._embedded && status._embedded.eperson;
  if (!ep) return null;
  const md = (key) => ((ep.metadata || {})[key] || [])[0]?.value || '';
  const user = {
    email: ep.email,
    name: [md('eperson.firstname'), md('eperson.lastname')].filter(Boolean).join(' ') || ep.email,
  };
  const sites = await rest('/api/core/sites', token);
  const site = sites?._embedded?.sites?.[0]?._links?.self?.href;
  if (!site) throw new DSpaceError('no Site object in DSpace');
  const authz = await rest(
    `/api/authz/authorizations/search/object?uri=${encodeURIComponent(site)}&feature=administratorOf`, token);
  const admin = !!(authz && authz.page && authz.page.totalElements > 0);
  return { user, admin };
}

/**
 * Ask dspace-plain who is logged in with this session. Only the session
 * cookie is sent, to the configured internal address; plain checks the
 * session's token with DSpace (authn/status, administratorOf on the Site).
 * Returns {user, admin} or null (not logged in, or plain not running: e.g.
 * an old cookie after a switch to Angular). Throws DSpaceError when plain
 * says DSpace does not answer, or answers something unexpected.
 */
async function checkPlain(sessionId) {
  let resp;
  try {
    resp = await fetch(PLAIN_SESSION_URL, {
      headers: { Cookie: `plain_session=${sessionId}`, Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    log(`plain session check: plain unreachable (${e.cause?.code || e.message}), treated as not logged in`);
    return null;
  }
  if (resp.status === 503) throw new DSpaceError('dspace-plain: DSpace did not answer');
  if (resp.status !== 200 || !/^application\/json\b/.test(resp.headers.get('content-type') || '')) {
    throw new DSpaceError(`dspace-plain ${PLAIN_SESSION_URL}: HTTP ${resp.status}` +
      (resp.status === 404 ? ' (is iplweb-session-info in PLAIN_PLUGINS?)' : ''));
  }
  let data;
  try {
    data = await resp.json();
  } catch (e) {
    if (e instanceof SyntaxError) throw new DSpaceError('dspace-plain session-info: not JSON');
    throw e;
  }
  if (!data || data.authenticated !== true) return null;
  if (typeof data.email !== 'string' || !data.email) throw new DSpaceError('dspace-plain session-info: no e-mail');
  const user = { email: data.email, name: typeof data.name === 'string' && data.name ? data.name : data.email };
  return { user, admin: data.siteAdmin === true };
}

// -------------------------------------------------------------------- pages

const TEXT = {
  en: {
    title: 'Scheduled tasks (Cronicle)',
    login: 'The scheduled tasks panel is for DSpace administrators. Log in to DSpace first.',
    loginButton: 'Log in to DSpace',
    waiting: 'This page checks every few seconds whether you are logged in and then opens the panel.',
    forbidden: 'You are logged in to DSpace as %s, but only administrators can open the scheduled tasks panel.',
    error: 'DSpace did not answer, try again in a moment.',
    loggedOut: 'You have left the scheduled tasks panel.',
    back: 'Back to the repository',
    again: 'Open the panel again',
  },
  pl: {
    title: 'Zadania okresowe (Cronicle)',
    login: 'Panel zadań okresowych jest dostępny dla administratorów DSpace. Najpierw zaloguj się w DSpace.',
    loginButton: 'Zaloguj się w DSpace',
    waiting: 'Ta strona co kilka sekund sprawdza, czy jesteś zalogowany, i wtedy otworzy panel.',
    forbidden: 'Jesteś zalogowany w DSpace jako %s, ale panel zadań okresowych mogą otwierać tylko administratorzy.',
    error: 'DSpace nie odpowiada, spróbuj za chwilę.',
    loggedOut: 'Wylogowano z panelu zadań okresowych.',
    back: 'Wróć do repozytorium',
    again: 'Otwórz panel ponownie',
  },
};

function lang(req) {
  const al = (req.headers['accept-language'] || '').toLowerCase();
  const pl = al.indexOf('pl');
  const en = al.indexOf('en');
  return pl >= 0 && (en < 0 || pl < en) ? 'pl' : 'en';
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(res, status, req, body, { refresh = 0, headers = {} } = {}) {
  const t = TEXT[lang(req)];
  const html = `<!doctype html><html lang="${lang(req)}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}<title>${esc(t.title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:36em;margin:4em auto;padding:0 1em;line-height:1.5}
a.button{display:inline-block;padding:.5em 1em;background:#1f4e79;color:#fff;text-decoration:none;border-radius:4px}
.muted{color:#666;font-size:.9em}</style></head><body><h1>${esc(t.title)}</h1>${body}</body></html>`;
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(html);
}

function json(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(data));
}

function redirect(res, location, headers = {}) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', ...headers });
  res.end();
}

/** Only local paths of the panel are accepted as redirect targets. */
function safeNext(next) {
  return typeof next === 'string' && next.startsWith(`${BASE}/`) && !next.startsWith(`${AUTH}/`) &&
    !/[\\\r\n]/.test(next) ? next : `${BASE}/`;
}

// ----------------------------------------------------------------- handlers

function handleCheck(req, res) {
  const session = readSession(req.headers.cookie);
  if (session) {
    res.writeHead(200, { 'X-Cronicle-User': session.email });
    return res.end();
  }
  const method = req.headers['x-forwarded-method'] || req.method;
  const uri = req.headers['x-forwarded-uri'] || `${BASE}/`;
  const wantsPage = method === 'GET' && /text\/html/.test(req.headers.accept || '');
  if (wantsPage) return redirect(res, `${AUTH}/login?next=${encodeURIComponent(safeNext(uri))}`);
  return json(res, 401, { code: 'session', description: 'Not logged in (DSpace administrators only).' });
}

async function handleLogin(req, res, url) {
  const t = TEXT[lang(req)];
  const next = safeNext(url.searchParams.get('next'));
  const token = dspaceToken(req.headers.cookie);
  const plainId = PLAIN_SESSION_URL ? plainSession(req.headers.cookie) : null;
  let result = null;
  try {
    if (token) result = await checkDSpace(token);
    // a logged-in Angular session decides; otherwise the dspace-plain one, if any
    if (!result && plainId) result = await checkPlain(plainId);
  } catch (e) {
    if (!(e instanceof DSpaceError)) throw e;
    log('login: DSpace check failed:', e.message);
    return page(res, 503, req, `<p>${esc(t.error)}</p>`, { refresh: 10 });
  }
  if (result && result.admin) {
    log(`login: ${result.user.email}`);
    return redirect(res, next, { 'Set-Cookie': sessionCookie(makeSession(result.user), SESSION_HOURS * 3600) });
  }
  if (result) {
    log(`login refused, not an administrator: ${result.user.email}`);
    return page(res, 403, req, `<p>${esc(t.forbidden).replace('%s', `<b>${esc(result.user.email)}</b>`)}</p>` +
      `<p><a href="/">${esc(t.back)}</a></p>`);
  }
  // Not logged in. Angular's login page cannot send the user back to a page
  // outside the Angular app, so log in in another tab and let this page notice
  // the session cookie (same host) when it refreshes. dspace-plain's login
  // page follows ?next= (local paths only) back here.
  const login = `/login?next=${encodeURIComponent(`${AUTH}/login?next=${encodeURIComponent(next)}`)}`;
  return page(res, 200, req,
    `<p>${esc(t.login)}</p><p><a class="button" href="${esc(login)}" target="_blank" rel="opener">${esc(t.loginButton)}</a></p>` +
    `<p class="muted">${esc(t.waiting)}</p>`, { refresh: 5 });
}

function handleUser(req, res) {
  // Called by Cronicle (server to server) with the browser's Cookie header.
  const session = readSession(req.headers.cookie);
  if (!session) return json(res, 200, { code: 0, location: `${AUTH}/login?next=` });
  const username = session.email.toLowerCase().replace(/[^\w.-]/g, '_');
  return json(res, 200, {
    code: 0,
    username,
    user: { full_name: session.name, email: session.email, privileges: { admin: 1 } },
  });
}

function handleLogout(req, res) {
  const t = TEXT[lang(req)];
  page(res, 200, req, `<p>${esc(t.loggedOut)}</p><p><a href="/">${esc(t.back)}</a> · ` +
    `<a href="${BASE}/">${esc(t.again)}</a></p>`, { headers: { 'Set-Cookie': sessionCookie('', 0) } });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname;
  let result;
  if (route === `${AUTH}/check`) result = handleCheck(req, res);
  else if (route === `${AUTH}/login`) result = handleLogin(req, res, url);
  else if (route === `${AUTH}/user`) result = handleUser(req, res);
  else if (route === `${AUTH}/logout`) result = handleLogout(req, res);
  else if (route === '/healthz') result = json(res, 200, { ok: true });
  else result = json(res, 404, { code: 'notfound', description: 'Not found' });
  Promise.resolve(result).catch((e) => {
    console.error('cronicle-sso: request failed:', e);
    if (!res.headersSent) json(res, 500, { code: 'error', description: 'Internal error' });
    else res.end();
  });
});

if (require.main === module) {
  server.listen(PORT, () => log(`cronicle-sso listening on :${PORT}, DSpace REST ${REST}, ` +
    `dspace-plain ${PLAIN_SESSION_URL || 'off'}, session ${SESSION_HOURS} h`));
}

module.exports = { server, readSession, plainSession, dspaceToken, safeNext };
