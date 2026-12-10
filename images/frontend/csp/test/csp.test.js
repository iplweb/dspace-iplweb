// The web interface's Content-Security-Policy (proxy/Caddyfile) in a real
// browser, headless Chromium: the page is served with the policy taken from
// the Caddyfile. The async stylesheet's onload="this.media='all'" (the Angular
// build's index.html) must run, any other inline handler must not.
// Run: cd images/frontend/csp && npm ci && npx playwright-core install chromium && npm test
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');

const { chromium } = require('playwright-core');

const CADDYFILE = path.resolve(__dirname, '../../../../proxy/Caddyfile');

/** The UI policy of the Caddyfile, {$VAR:} slots left empty. */
function caddyPolicy() {
  const match = fs.readFileSync(CADDYFILE, 'utf8').match(/\?Content-Security-Policy "([^"]*)"/);
  assert.ok(match, 'no ?Content-Security-Policy in proxy/Caddyfile');
  return match[1].replace(/\{\$[A-Z_]+:[^}]*\}/g, '').replace(/ +/g, ' ');
}

/** The policy before this change: inline handlers allowed. */
function oldPolicy() {
  return caddyPolicy().replace(/script-src-attr [^;]*;/, "script-src-attr 'unsafe-inline';");
}

// Injected handlers each record their name; the external script (allowed by
// script-src 'self') sets up the record and collects CSP violation reports.
const PAGE = `<!DOCTYPE html>
<html><head>
<script src="/record.js"></script>
<link rel="stylesheet" href="/styles.css" media="print" onload="this.media='all'">
</head><body>
<p id="text">Text</p>
<img src="/missing.png" onerror="window.__ran.push('img onerror')">
<svg onload="window.__ran.push('svg onload')"></svg>
<details open ontoggle="window.__ran.push('details ontoggle')"><summary>s</summary>d</details>
<img src="/missing2.png" onerror="this.media='all';window.__ran.push('lookalike')">
</body></html>`;

const FILES = {
  '/record.js': ['text/javascript', `window.__ran = []; window.__violations = [];
document.addEventListener('securitypolicyviolation', (e) => {
  window.__violations.push(e.effectiveDirective);
});`],
  '/styles.css': ['text/css', '#text { color: rgb(1, 2, 3); }'],
};

let server;
let base;
let browser;

before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const policy = url.searchParams.has('old') ? oldPolicy() : caddyPolicy();
    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': policy });
      res.end(PAGE);
    } else if (FILES[url.pathname]) {
      res.writeHead(200, { 'Content-Type': FILES[url.pathname][0] });
      res.end(FILES[url.pathname][1]);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  try {
    browser = await chromium.launch();
  } catch (e) {
    throw new Error(`Cannot start Chromium; install it with "npx playwright-core install chromium".\n${e}`);
  }
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function load(query) {
  const page = await browser.newPage();
  await page.goto(`${base}/${query}`);
  await page.waitForLoadState('load');
  await page.waitForTimeout(300);
  return page;
}

describe('UI Content-Security-Policy, inline event handlers', () => {
  it('the policy has no unsafe-inline for handlers', () => {
    assert.doesNotMatch(caddyPolicy(), /script-src-attr[^;]*'unsafe-inline'/);
  });

  it('the old policy runs injected handlers: the test sees the bug', async () => {
    const page = await load('?old=1');
    const ran = await page.evaluate('window.__ran');
    assert.ok(ran.includes('img onerror'), JSON.stringify(ran));
    await page.close();
  });

  it('injected handlers do not run', async () => {
    const page = await load('');
    assert.deepEqual(await page.evaluate('window.__ran'), []);
    const violations = await page.evaluate('window.__violations');
    assert.ok(violations.includes('script-src-attr'), JSON.stringify(violations));
    await page.close();
  });

  it("the stylesheet's onload runs: the page gets its styles", async () => {
    const page = await load('');
    assert.equal(await page.evaluate("document.querySelector('link[rel=stylesheet]').media"), 'all');
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('text')).color"), 'rgb(1, 2, 3)');
    await page.close();
  });
});
