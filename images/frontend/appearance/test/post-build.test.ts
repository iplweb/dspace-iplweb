// Tests for post-build.js: the step that replaces the Google Fonts @import in
// the built dspace theme stylesheet with the self-hosted Nunito, so no request
// goes to Google on page load (README: "self-hosted fonts, nothing is loaded
// from Google"). Both regressions these cover shipped once: the minified
// string-form @import, and the hashed theme filename, each slipped through.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// post-build.js is CommonJS; import via createRequire.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { degoogle, importsGoogleFonts, THEME_FILE, LOCAL_IMPORT } = require('../post-build.js');

const GOOGLE_CSS2 = 'https://fonts.googleapis.com/css2?family=Nunito:ital,wght@0,200;0,400;1,800&display=swap';

test('replaces the url() form of the Google Fonts import', () => {
  const css = `@import url("${GOOGLE_CSS2}");body{color:red}`;
  const out = degoogle(css);
  assert.ok(!importsGoogleFonts(out), 'Google Fonts import must be gone');
  assert.ok(out.includes(LOCAL_IMPORT));
  assert.ok(out.includes('body{color:red}'), 'rest of the CSS is kept');
});

test('replaces the minified bare-string form (@import"...")', () => {
  // What the production minifier actually emits: no url(), quote glued to @import.
  const css = `@import"${GOOGLE_CSS2}";body{}`;
  const out = degoogle(css);
  assert.ok(!importsGoogleFonts(out), 'bare-string Google Fonts import must be gone');
  assert.equal(out, `${LOCAL_IMPORT}body{}`);
});

test('leaves CSS without the Google import untouched', () => {
  const css = '@import url("assets/appearance/fonts/nunito-legacy.css");h1{}';
  assert.equal(importsGoogleFonts(css), false);
  assert.equal(degoogle(css), css);
});

test('theme-file matcher accepts plain and hashed names, rejects others', () => {
  for (const f of ['dspace-theme.css', 'base-theme.css', 'custom-theme.css',
                   'dspace-theme.c12ac5fe20ff6739a.css']) {
    assert.ok(THEME_FILE.test(f), `${f} should match`);
  }
  for (const f of ['styles.f3b1fba60ec7970c.css', 'theme.scss', 'dspace-theme.css.map']) {
    assert.ok(!THEME_FILE.test(f), `${f} should not match`);
  }
});
