// Run after "npm run build:prod" (docs/appearance.md): the dspace theme
// stylesheet imports Nunito from Google Fonts, a third-party request on every
// page. Point it to the bundled copy (assets/appearance/fonts/nunito-legacy.css,
// written by build.js, same family name). Done on the built CSS because the
// Sass/webpack build would try to resolve a local @import itself.
//
// Usage: node post-build.js <dspace-angular source dir>
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const browser = path.join(process.argv[2] || '/app', 'dist/browser');
const GOOGLE = /@import\s*url\(["']?https:\/\/fonts\.googleapis\.com\/css2\?family=Nunito[^)]*\)\s*;?/g;
let patched = 0;
for (const file of fs.readdirSync(browser).filter((f) => /^[\w-]+-theme\.css$/.test(f))) {
  const full = path.join(browser, file);
  const css = fs.readFileSync(full, 'utf8');
  if (!css.includes('fonts.googleapis.com/css2?family=Nunito')) continue;
  const out = css.replace(GOOGLE, '@import url("assets/appearance/fonts/nunito-legacy.css");');
  fs.writeFileSync(full, out);
  if (fs.existsSync(`${full}.gz`)) fs.writeFileSync(`${full}.gz`, zlib.gzipSync(out, { level: 9 }));
  if (fs.existsSync(`${full}.br`)) fs.writeFileSync(`${full}.br`, zlib.brotliCompressSync(out));
  console.log(`${file}: Google Fonts import replaced by the bundled Nunito`);
  patched++;
}
if (!patched) {
  console.log('post-build: no Google Fonts import found in the theme stylesheets (nothing to replace)');
}
