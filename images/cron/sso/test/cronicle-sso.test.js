// Tests of the Cronicle login bridge (../cronicle-sso.js) against a fake
// DSpace REST API and a fake dspace-plain session-info endpoint.
// Run: node --test images/cron/sso/test/
'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const { after, before, beforeEach, test } = require('node:test');

const ADMIN_JWT = 'aaa.admin.sig';
const USER_JWT = 'aaa.user.sig';
const ADMIN_SESSION = 'w1.' + 'A'.repeat(43);
const USER_SESSION = 'B'.repeat(43);

let dspace;
let plain;
let sso;
let base;
let plainAsked; // Cookie headers plain received
let plainMode; // 'ok' | 'down503' | 'html404'

function listen(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
const url = (server) => `http://127.0.0.1:${server.address().port}`;

before(async () => {
  dspace = await listen((req, res) => {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (token !== ADMIN_JWT && token !== USER_JWT) return send(401, {});
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/server/api/authn/status') {
      return send(200, { authenticated: true, _embedded: { eperson: { email: token === ADMIN_JWT ? 'admin@x.org' : 'user@x.org' } } });
    }
    if (path === '/server/api/core/sites') {
      return send(200, { _embedded: { sites: [{ _links: { self: { href: 'http://backend/server/api/core/sites/1' } } }] } });
    }
    if (path === '/server/api/authz/authorizations/search/object') {
      return send(200, { page: { totalElements: token === ADMIN_JWT ? 1 : 0 } });
    }
    return send(404, {});
  });
  plain = await listen((req, res) => {
    plainAsked.push(req.headers.cookie);
    if (plainMode === 'down503') {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      return res.end('{"error":"dspace"}');
    }
    if (plainMode === 'html404') {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      return res.end('<p>not found</p>');
    }
    const id = /plain_session=([^;]+)/.exec(req.headers.cookie || '')?.[1];
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    if (id === ADMIN_SESSION) {
      return res.end(JSON.stringify({ authenticated: true, email: 'admin@x.org', name: 'Ad Min', siteAdmin: true, impersonating: false }));
    }
    if (id === USER_SESSION) {
      return res.end(JSON.stringify({ authenticated: true, email: 'user@x.org', name: 'Us Er', siteAdmin: false, impersonating: false }));
    }
    return res.end('{"authenticated":false}');
  });
  process.env.CRON_SECRET_KEY = 'test-secret';
  process.env.DSPACE_REST_URL = `${url(dspace)}/server`;
  process.env.PLAIN_SESSION_URL = `${url(plain)}/_iplweb/session-info`;
  process.env.DSPACE_PUBLIC_URL = 'http://site.example';
  sso = require('../cronicle-sso.js');
  await new Promise((resolve) => sso.server.listen(0, '127.0.0.1', resolve));
  base = url(sso.server);
});

after(() => {
  sso.server.close();
  dspace.close();
  plain.close();
});

beforeEach(() => {
  plainAsked = [];
  plainMode = 'ok';
});

const login = (cookie, next = '/cronicle/#Home') => fetch(`${base}/cronicle/_auth/login?next=${encodeURIComponent(next)}`, {
  redirect: 'manual', headers: cookie ? { Cookie: cookie } : {},
});
const angular = (jwt) => `dsAuthInfo=${encodeURIComponent(JSON.stringify({ accessToken: jwt, expires: Date.now() + 1e6 }))}`;

test('an administrator logged in through dspace-plain gets the panel cookie', async () => {
  const r = await login(`foo=bar; plain_session=${ADMIN_SESSION}; other=1`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/cronicle/#Home');
  const cookie = r.headers.get('set-cookie');
  assert.match(cookie, /^cronicle_sso=[^;]+; Path=\/cronicle;.*HttpOnly; SameSite=Lax/);
  // only the plain session cookie went to plain
  assert.deepEqual(plainAsked, [`plain_session=${ADMIN_SESSION}`]);
  // and the panel cookie is accepted by forward_auth
  const check = await fetch(`${base}/cronicle/_auth/check`, { headers: { Cookie: cookie.split(';')[0] } });
  assert.equal(check.status, 200);
  assert.equal(check.headers.get('x-cronicle-user'), 'admin@x.org');
});

test('a dspace-plain user who is not an administrator is refused', async () => {
  const r = await login(`plain_session=${USER_SESSION}`);
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.match(await r.text(), /user@x\.org/);
});

test('anonymous, unknown and malformed plain sessions get the login page', async () => {
  for (const cookie of [null, `plain_session=${'C'.repeat(43)}`, 'plain_session=x', 'plain_session=a%0d%0ab']) {
    const r = await login(cookie);
    assert.equal(r.status, 200, String(cookie));
    assert.equal(r.headers.get('set-cookie'), null);
    const body = await r.text();
    // the login link brings the user back here through plain's ?next=
    assert.match(body, /href="\/login\?next=%2Fcronicle%2F_auth%2Flogin%3Fnext%3D%252Fcronicle%252F%2523Home"/);
  }
  // malformed ids are not even sent to plain
  assert.equal(plainAsked.length, 1);
});

test('the Angular session still works and is asked first', async () => {
  const r = await login(`${angular(ADMIN_JWT)}; plain_session=${USER_SESSION}`);
  assert.equal(r.status, 302);
  assert.deepEqual(plainAsked, []);
  const refused = await login(angular(USER_JWT));
  assert.equal(refused.status, 403);
});

test('plain unable to ask DSpace, or plain without the plugin: an error page, no cookie', async () => {
  for (const mode of ['down503', 'html404']) {
    plainMode = mode;
    const r = await login(`plain_session=${ADMIN_SESSION}`);
    assert.equal(r.status, 503, mode);
    assert.equal(r.headers.get('set-cookie'), null);
  }
});

test('no open redirect after a plain login', async () => {
  for (const next of ['https://evil.example/', '//evil.example/', '/cronicle/_auth/logout', '/\\evil.example']) {
    const r = await login(`plain_session=${ADMIN_SESSION}`, next);
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/cronicle/', next);
  }
});

test('plainSession accepts the ids plain makes', () => {
  assert.equal(sso.plainSession(`plain_session=${ADMIN_SESSION}`), ADMIN_SESSION);
  assert.equal(sso.plainSession(`plain_session=${USER_SESSION}`), USER_SESSION);
  for (const bad of ['plain_session=', 'plain_session=short', `plain_session=${'A'.repeat(30)}%0d%0a`,
    `plain_session=../${'A'.repeat(40)}`, `plain_session=w1.w2.${'A'.repeat(43)}`]) {
    assert.equal(sso.plainSession(bad), null, bad);
  }
});
