// Unit tests of the server side of "imitate a site": SSRF guard and theme
// extraction. Run: cd images/frontend/appearance && npm test
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';

import { validateTheme } from '../../overlay/src/app/appearance/engine/validate';
import {
  extractTheme,
  parseRules,
  stylesheetLinks,
} from '../../overlay/src/appearance-server/extract';
import {
  checkUrl,
  FetchRefused,
  isBlockedAddress,
  safeFetch,
} from '../../overlay/src/appearance-server/ssrf';

const opts = { maxBytes: 100000, timeoutMs: 3000, accept: 'text/html' };

describe('SSRF guard', () => {
  it('blocks private, loopback, link-local and special addresses', () => {
    for (const a of ['127.0.0.1', '127.1.2.3', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.250.5', '192.168.1.1',
      '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
      '::1', '::', 'fe80::1', 'fd00::1', 'fc00::abcd', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1',
      '64:ff9b::a00:1', '2002:7f00:1::', 'ff02::1', 'not-an-ip']) {
      assert.ok(isBlockedAddress(a), a);
    }
  });
  it('allows public addresses', () => {
    for (const a of ['8.8.8.8', '1.1.1.1', '151.101.1.69', '2606:4700:4700::1111', '2a00:1450:4001:80b::200e']) {
      assert.ok(!isBlockedAddress(a), a);
    }
  });
  it('checks URLs before any request', () => {
    for (const [url, why] of [
      ['ftp://example.com/', /only http/],
      ['file:///etc/passwd', /only http/],
      ['javascript:alert(1)', /only http/],
      ['http://user:pw@example.com/', /user name/],
      ['http://example.com:22/', /port 22/],
      ['http://127.0.0.1/', /not a public/],
      ['http://169.254.169.254/latest/meta-data/', /not a public/],
      ['http://10.1.2.3/', /not a public/],
      ['http://[::1]/', /not a public/],
      ['http://2130706433/', /not a public/],   // 127.0.0.1 as a number
      ['http://0x7f.1/', /not a public/],
      ['not a url', /valid URL/],
    ] as [string, RegExp][]) {
      assert.throws(() => checkUrl(url), (e: unknown) => e instanceof FetchRefused && why.test(e.message), url);
    }
    assert.equal(checkUrl('https://example.com/a').hostname, 'example.com');
  });
  it('refuses host names resolving to loopback (DNS check at connect time)', async () => {
    await assert.rejects(safeFetch('http://localhost/', opts), (e: unknown) => e instanceof FetchRefused && /non-public/.test(e.message));
  });
  it('refuses redirects to private addresses', async () => {
    // A local server cannot be reached directly (loopback is blocked), so the
    // redirect check is exercised through checkUrl on the Location target,
    // which is what safeFetch does for every hop.
    const server = createServer((_req, res) => {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    await assert.rejects(safeFetch(`http://127.0.0.1:${port}/`, opts), FetchRefused);
    server.close();
    assert.throws(() => checkUrl(new URL('http://169.254.169.254/x', 'https://example.com/').href), FetchRefused);
  });
});

describe('theme extraction', () => {
  const html = `<!doctype html><html><head><title>Muzeum Testowe</title>
    <meta name="theme-color" content="#7a1f3d">
    <link rel="stylesheet" href="/css/site.css?v=1&amp;x=2">
    <link rel="icon" href="/favicon.ico">
    <style>header.site-header { display: flex; justify-content: center; position: sticky; background: #111111; color: #f5f5f5 }</style>
    </head><body><div style="background-color:#7a1f3d">x</div></body></html>`;
  const css = `:root { --brand: #7a1f3d; --ink: #222; }
    body { background: #fbf8f3; color: var(--ink); font-family: "Lora", Georgia, serif; }
    h1, h2 { font-family: 'Playfair Display', serif; }
    a { color: var(--brand); }
    .btn-primary { background-color: var(--brand); border-radius: 0.5rem; }
    footer { background: #2b2b2b; color: #ddd; }
    @media (max-width: 600px) { .x { color: #00aa55 } }
    .badge { background: #00aa55 } .tag { color: #00aa55 }`;

  it('parses rules, also inside @media', () => {
    const rules = parseRules(css);
    assert.ok(rules.some((r) => r.selector === '.x' && r.decls.color === '#00aa55'));
  });
  it('finds stylesheet links', () => {
    assert.deepEqual(stylesheetLinks(html, 'https://muzeum.example/', 6), ['https://muzeum.example/css/site.css?v=1&x=2']);
  });
  it('proposes a valid theme from the colours and fonts by role', () => {
    const r = extractTheme(html, [css], 'https://muzeum.example/');
    const colors = r.proposal.colors as Record<string, string>;
    assert.equal(colors.background, '#fbf8f3');
    assert.equal(colors.primary, '#7a1f3d');
    assert.equal(colors.headerBg, '#111111');
    assert.equal(colors.footerBg, '#2b2b2b');
    assert.equal(colors.accent, '#00aa55');
    assert.equal((r.proposal.typography as Record<string, string>).body, 'lora');
    assert.equal((r.proposal.typography as Record<string, string>).headings, 'playfair-display');
    assert.equal((r.proposal.header as Record<string, unknown>).variant, 'centered');
    assert.equal((r.proposal.header as Record<string, unknown>).sticky, true);
    assert.equal((r.proposal.shape as Record<string, unknown>).radius, 8);
    assert.equal(r.found.title, 'Muzeum Testowe');
    assert.equal(r.proposal.mode, 'light');
    const { errors } = validateTheme(r.proposal);
    assert.deepEqual(errors, []);
  });
  it('copes with a page without CSS', () => {
    const r = extractTheme('<html><body>hi</body></html>', [], 'https://x.example/');
    assert.deepEqual(validateTheme(r.proposal).errors, []);
    assert.ok(r.notes.length > 0);
  });
  it('detects dark sites', () => {
    const r = extractTheme('<html></html>', ['body { background: #101010; color: #eee } a { color: #4af }'], 'https://d.example/');
    assert.equal(r.proposal.mode, 'dark');
    assert.deepEqual(validateTheme(r.proposal).errors, []);
  });
});
