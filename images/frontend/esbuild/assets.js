// Run before every `ng build` of the converted tree (convert.js puts it in
// scripts/ and in the build scripts of package.json). Does what upstream's
// webpack configuration did around the compilation (webpack/webpack.common.ts):
//
//   * src/assets/**/*.json5 -> .esbuild-gen/assets/**/<name>[.<md5>].json
//     (CopyWebpackPlugin's transform; the md5 of the JSON5 file in
//     production), copied into dist/browser/assets by the "assets" option;
//   * process.env.languageHashes (EnvironmentPlugin): the md5 of every
//     src/assets/i18n/*.json5, which the browser and the SSR server use to
//     find <lang>.<md5>.json; written into the "define" option of angular.json.
//
// Usage (from the source tree): node scripts/iplweb-esbuild-assets.js
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const JSON5 = require(require.resolve('json5', { paths: [root] }));

const prod = process.env.NODE_ENV === 'production';
const md5 = (file) => crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

const assets = path.join(root, 'src', 'assets');
const gen = path.join(root, '.esbuild-gen');
fs.rmSync(gen, { recursive: true, force: true });
let converted = 0;
for (const file of walk(assets).filter((f) => f.endsWith('.json5'))) {
  const rel = path.relative(assets, file).slice(0, -'.json5'.length);
  const out = path.join(gen, 'assets', `${rel}${prod ? `.${md5(file)}` : ''}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(JSON5.parse(fs.readFileSync(file, 'utf8'))));
  converted++;
}

const i18n = path.join(assets, 'i18n');
const languageHashes = Object.fromEntries(fs.readdirSync(i18n)
  .filter((f) => f.endsWith('.json5'))
  .sort()
  .map((f) => [f, md5(path.join(i18n, f))]));
if (!languageHashes['en.json5']) {
  throw new Error(`${i18n}/en.json5 not found`);
}

const angularJson = path.join(root, 'angular.json');
const config = JSON.parse(fs.readFileSync(angularJson, 'utf8'));
const options = config.projects['dspace-angular'].architect.build.options;
if (!options.define || !('process.env.languageHashes' in options.define)) {
  throw new Error('angular.json: build.options.define has no process.env.languageHashes (tree not converted by convert.js?)');
}
options.define['process.env.languageHashes'] = JSON.stringify(languageHashes);
fs.writeFileSync(angularJson, JSON.stringify(config, null, 2) + '\n');
console.log(`esbuild assets: ${converted} JSON5 file(s) converted, ${Object.keys(languageHashes).length} language hashes`);
