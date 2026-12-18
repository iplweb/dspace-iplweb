// Lets server-side rendering wait for lazily loaded code, as it did with
// webpack. Run on dist/server after the build.
//
// The application builder splits the SSR server into ES module chunks and
// keeps each lazy import() as a native dynamic import. Zone.js cannot see a
// native import(), so Angular may count the page as finished while one is
// still loading and render it without that part: every themed component
// (thumbnails, badges, file links, menu entries) loaded after the last REST
// response came out empty. webpack's server bundle was one file whose import()
// was a promise inside the zone, so the render waited for it.
//
// Every import("./chunk-*.mjs") of the server chunks becomes
// globalThis.__iplwebZoneImport(import("./chunk-*.mjs")): a Zone.js macrotask
// is pending until the module has loaded (esm-shims.server.ts defines it).
//
// Usage: node zone-imports.js <dist/server directory>
'use strict';
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
if (!dir || !fs.existsSync(path.join(dir, 'server.mjs'))) {
  console.error('usage: node zone-imports.js <dist/server directory with server.mjs>');
  process.exit(2);
}

const IMPORT = /\bimport\("(\.\/chunk-[A-Za-z0-9_-]+\.mjs)"\)/g;
const WRAPPED = 'globalThis.__iplwebZoneImport(import(';
let files = 0;
let imports = 0;
let already = 0;
for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.mjs'))) {
  const file = path.join(dir, name);
  const text = fs.readFileSync(file, 'utf8');
  already += text.split(WRAPPED).length - 1;
  let n = 0;
  const out = text.replace(IMPORT, (m, chunk, offset) => {
    if (text.slice(Math.max(0, offset - WRAPPED.length + 'import('.length), offset + 'import('.length) === WRAPPED) {
      return m;
    }
    n++;
    return `globalThis.__iplwebZoneImport(import("${chunk}"))`;
  });
  if (n) {
    fs.writeFileSync(file, out);
    files++;
    imports += n;
  }
}

const shim = fs.readdirSync(dir).some((f) => f.endsWith('.mjs')
  && /__iplwebZoneImport\s*(\?\?)?=[^=]/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
if (!shim) {
  console.error('zone-imports: __iplwebZoneImport is not defined in the server bundle (esm-shims.server.ts not imported by server.ts?)');
  process.exit(1);
}
if (imports + already < 100) {
  console.error(`zone-imports: only ${imports + already} lazy chunk imports found in ${dir}; the builder's output changed?`);
  process.exit(1);
}
console.log(`zone-imports: ${imports} lazy import(s) in ${files} server file(s) wrapped` + (already ? ` (${already} already)` : ''));
