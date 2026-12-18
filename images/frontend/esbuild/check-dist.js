// Checks the output of the esbuild build (esbuild/convert.js) before the image
// is made, after appearance/post-build.js: the files the runtime expects are
// there, and no stylesheet loads fonts from Google. Fails the image build
// otherwise.
//
//   dist/server/server.mjs            the SSR server (PM2, entrypoint.sh)
//   dist/browser/index.csr.html       the page the server renders into
//   dist/browser/<theme>-theme.css    every theme stylesheet of angular.json
//                                     (unhashed: the server hashes them at start)
//   dist/browser/assets/i18n/<lang>.<md5>.json  for every language hash the
//                                     bundles were built with
//   url(./media/...) of the top-level stylesheets: the files exist (Font
//                                     Awesome and Leaflet images)
//
// Usage: node check-dist.js <dspace-angular source dir>
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root) {
  console.error('usage: node check-dist.js <source dir>');
  process.exit(2);
}
const browser = path.join(root, 'dist', 'browser');
const problems = [];
const need = (rel) => {
  if (!fs.existsSync(path.join(root, rel))) problems.push(`${rel} is missing`);
};

need('dist/server/server.mjs');
need('dist/browser/index.csr.html');
if (fs.existsSync(path.join(browser, 'index.html'))) {
  problems.push('dist/browser/index.html exists: the server reads index.csr.html');
}

const options = JSON.parse(fs.readFileSync(path.join(root, 'angular.json'), 'utf8'))
  .projects['dspace-angular'].architect.build.options;
for (const style of options.styles) {
  if (typeof style === 'object' && style.inject === false) need(`dist/browser/${style.bundleName}.css`);
}

const hashes = JSON.parse(options.define['process.env.languageHashes']);
if (!Object.keys(hashes).length) problems.push('angular.json: no language hashes defined');
for (const [file, hash] of Object.entries(hashes)) {
  need(`dist/browser/assets/i18n/${file.replace(/\.json5$/, '')}.${hash}.json`);
}

let checkedUrls = 0;
for (const css of fs.readdirSync(browser).filter((f) => f.endsWith('.css'))) {
  const text = fs.readFileSync(path.join(browser, css), 'utf8');
  if (/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(text)) {
    problems.push(`dist/browser/${css} loads fonts from Google (appearance/post-build.js did not replace the import)`);
  }
  for (const m of text.matchAll(/url\(\s*["']?(\.\/media\/[^"')?#]+)/g)) {
    checkedUrls++;
    if (!fs.existsSync(path.join(browser, m[1]))) problems.push(`dist/browser/${css}: ${m[1]} does not exist`);
  }
}
if (!checkedUrls) problems.push('no url(./media/...) in the stylesheets: Font Awesome fonts not bundled?');

if (problems.length) {
  for (const p of problems) console.error(`check-dist: ${p}`);
  process.exit(1);
}
console.log(`check-dist: server.mjs, index.csr.html, theme stylesheets, ${Object.keys(hashes).length} translations, ${checkedUrls} bundled font/image URLs: OK`);
