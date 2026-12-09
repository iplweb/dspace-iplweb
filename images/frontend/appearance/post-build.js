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

const LOCAL_IMPORT = '@import url("assets/appearance/fonts/nunito-legacy.css");';

// Match both @import spellings the minifier may emit: the url() form
// `@import url("https://fonts.googleapis.com/...")` and the bare-string form
// `@import"https://fonts.googleapis.com/..."` (no url(), quotes glued to the
// keyword). An earlier version only matched the url() form, so the minified
// string form slipped through and Nunito was still fetched from Google on every
// page (the "nothing to replace" message was then a false all-clear).
const GOOGLE = /@import\s*(?:url\(\s*)?["']?https:\/\/fonts\.googleapis\.com\/css2\?family=Nunito[^"')]*["']?\s*\)?\s*;?/g;

// Match both the plain `<name>-theme.css` and the hashed `<name>-theme.<hash>.css`
// the build emits (the hashed file is the one the page actually loads); an
// earlier version matched only the plain name, so the served hashed stylesheet
// kept the Google Fonts import.
const THEME_FILE = /-theme\.(?:[0-9a-f]+\.)?css$/;

/** Does this CSS still pull Nunito from Google Fonts? */
function importsGoogleFonts(css) {
  return css.includes('fonts.googleapis.com/css2?family=Nunito');
}

/** Replace the Google Fonts @import with the bundled Nunito; returns the new CSS. */
function degoogle(css) {
  return css.replace(GOOGLE, LOCAL_IMPORT);
}

function run(srcDir) {
  const browser = path.join(srcDir || '/app', 'dist/browser');
  let patched = 0;
  for (const file of fs.readdirSync(browser).filter((f) => THEME_FILE.test(f))) {
    const full = path.join(browser, file);
    const css = fs.readFileSync(full, 'utf8');
    if (!importsGoogleFonts(css)) continue;
    const out = degoogle(css);
    fs.writeFileSync(full, out);
    if (fs.existsSync(`${full}.gz`)) fs.writeFileSync(`${full}.gz`, zlib.gzipSync(out, { level: 9 }));
    if (fs.existsSync(`${full}.br`)) fs.writeFileSync(`${full}.br`, zlib.brotliCompressSync(out));
    console.log(`${file}: Google Fonts import replaced by the bundled Nunito`);
    patched++;
  }
  if (!patched) {
    console.log('post-build: no Google Fonts import found in the theme stylesheets (nothing to replace)');
  }
  return patched;
}

module.exports = { GOOGLE, THEME_FILE, LOCAL_IMPORT, importsGoogleFonts, degoogle, run };

if (require.main === module) {
  run(process.argv[2]);
}
