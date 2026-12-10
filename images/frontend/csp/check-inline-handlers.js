#!/usr/bin/env node
// Fails the image build when the built UI contains an inline event-handler
// attribute (onload="...", onclick="...") that the proxy's
// Content-Security-Policy does not allow. proxy/Caddyfile allows only the
// handlers listed in inline-handlers.json ('unsafe-hashes' + their SHA-256
// hashes in script-src-attr), so any other one would be blocked in the
// browser; for the stylesheet's onload that means a page without styles.
// Usage: node check-inline-handlers.js <dist/browser directory>
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { allowed } = JSON.parse(fs.readFileSync(path.join(__dirname, 'inline-handlers.json'), 'utf8'));

function decode(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** The inline handlers of an HTML text: [{name, code}]. */
function inlineHandlers(html) {
  const found = [];
  const tag = /<[a-zA-Z][^>]*>/g;
  const attr = /\s(on[a-zA-Z]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (const t of html.match(tag) || []) {
    for (const m of t.matchAll(attr)) {
      found.push({ name: m[1].toLowerCase(), code: decode(m[2] ?? m[3] ?? m[4]) });
    }
  }
  return found;
}

function htmlFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return htmlFiles(p);
    return e.name.endsWith('.html') ? [p] : [];
  });
}

function hash(code) {
  return `'sha256-${crypto.createHash('sha256').update(code, 'utf8').digest('base64')}'`;
}

module.exports = { inlineHandlers, hash, allowed };

if (require.main === module) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: check-inline-handlers.js <dist/browser directory>');
    process.exit(2);
  }
  let bad = 0;
  for (const file of htmlFiles(dir)) {
    for (const h of inlineHandlers(fs.readFileSync(file, 'utf8'))) {
      if (!allowed.includes(h.code)) {
        bad++;
        console.error(`${file}: ${h.name}="${h.code}" (${hash(h.code)}) is not allowed by the proxy CSP;`
          + ' add it to images/frontend/csp/inline-handlers.json and its hash to script-src-attr in proxy/Caddyfile');
      }
    }
  }
  if (bad) process.exit(1);
  console.log(`inline handlers in ${dir}: only the allowed ones (${allowed.join(', ')})`);
}
