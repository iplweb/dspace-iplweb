// Moves the dspace-angular build from upstream's custom webpack configuration
// (@angular-builders/custom-webpack, webpack/*.ts) to Angular's esbuild-based
// application builder (@angular/build:application), docs/upstream-differences.md#built-with-esbuild.
// Run in the image build after the patches, the overlay and every other
// build step, right before the build itself; edits the source tree in place:
//
//   angular.json        "build": the application builder, browser and SSR
//                       server in one build (dist/browser, dist/server);
//                       assets: what webpack's CopyWebpackPlugin copied
//                       (Font Awesome fonts, src/themes/<theme>/assets for
//                       every theme present, robots.txt.ejs, the generated
//                       JSON translations); "server", "serve-ssr" and
//                       "prerender" removed (part of "build" now)
//   package.json        build scripts: assets.js first (JSON5 -> JSON and the
//                       languageHashes define, what webpack did), then ng build
//   tsconfig.json       @ng-dynamic-forms/* paths removed (esbuild does not
//                       apply tsconfig paths inside node_modules); the names are
//                       symlinks in node_modules instead
//   tsconfig.app.json   also compiles the SSR server
//   *.scss              the global variables and mixins imported explicitly
//                       (webpack's sass-resources-loader), "~node_modules/"
//                       imports without the tilde, Font Awesome's fonts bundled
//   themed-*.ts         themed lazy imports with the ".ts" extension (esbuild
//                       expands a template import into a literal glob)
//   themed.component.ts defer() instead of from(): esbuild's glob import throws
//                       synchronously for a theme without the component
//   server.ts           ESM bundle: default imports of CommonJS modules,
//                       __dirname/__filename shim, start under node and PM2,
//                       index.csr.html
//   server-app.config.ts  SSR translations from dist/browser/assets/i18n
//                       (assets are no longer copied to dist/server)
//   browser-orejime.service.ts  the cookie consent dialog's init() found
//                       through esbuild's CommonJS interop
//
// Every edit checks the text it expects and stops the build if upstream
// changed it, and so does a change of upstream's webpack configuration
// (WEBPACK_CONFIG below); running the script twice changes nothing the
// second time.
//
// Usage: node convert.js <dspace-angular source dir>
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root) {
  console.error('usage: node convert.js <source dir>');
  process.exit(2);
}
const HERE = __dirname;
const MARK = 'dspace-iplweb: esbuild';
const src = (rel) => path.join(root, rel);

class ConvertError extends Error {}

function fail(msg) {
  throw new ConvertError(msg);
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(src(rel), 'utf8'));
}

function writeJson(rel, data) {
  fs.writeFileSync(src(rel), JSON.stringify(data, null, 2) + '\n');
}

/** Exact text edits, as in the other build steps: each anchor must occur exactly once. */
function patch(rel, edits) {
  const file = src(rel);
  let text = fs.readFileSync(file, 'utf8');
  if (text.includes(MARK)) {
    console.log(`${rel}: already converted`);
    return;
  }
  for (const [anchor, replacement] of edits) {
    if (text.split(anchor).length !== 2) {
      fail(`${rel}: expected exactly one occurrence of ${JSON.stringify(anchor)}`);
    }
    text = text.replace(anchor, () => replacement);
  }
  fs.writeFileSync(file, text);
  console.log(`${rel}: converted`);
}

function walk(dir, filter) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p, filter);
    return filter(p) ? [p] : [];
  });
}

// ------------------------------------------------- upstream webpack config

// The webpack configuration this conversion replaces, as in dspace-10.2. If
// upstream changes it (a new copied asset, loader or plugin), the conversion
// must be checked against the change before the hash here is updated.
const WEBPACK_CONFIG = {
  'webpack/webpack.common.ts': '5ab45f01b5998501c202754b3e954c0c51c3a02982ad5e8611fa464bdba1f4d3',
  'webpack/webpack.browser.ts': '42e83999fc7d1a42fbf10e6e8eb598119531e8b3a1b0d1f851fcc5501922a52c',
  'webpack/webpack.prod.ts': 'c8de3ba5d5544e39711f155905c17c6cf50129f895688b6d3ff0b99f49599c33',
  'webpack/helpers.ts': '81488365d5b9419297d9c4e5b940c0856b9adecc518ffc036de0c8514569c200',
};

function checkWebpackConfig() {
  const crypto = require('crypto');
  for (const [rel, want] of Object.entries(WEBPACK_CONFIG)) {
    const got = crypto.createHash('sha256').update(fs.readFileSync(src(rel))).digest('hex');
    if (got !== want) {
      fail(`${rel} differs from the one this conversion was written for (sha256 ${got}): ` +
        'check what upstream changed and port it to convert.js/assets.js, then update WEBPACK_CONFIG');
    }
  }
  console.log('webpack configuration: as expected');
}

// --------------------------------------------------------------- angular.json

function themesWithAssets() {
  const themes = src('src/themes');
  return fs.readdirSync(themes, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(themes, e.name, 'assets')))
    .map((e) => e.name)
    .sort();
}

function convertAngularJson() {
  const json = readJson('angular.json');
  const project = json.projects && json.projects['dspace-angular'];
  if (!project) fail('angular.json: project "dspace-angular" not found');
  const targets = project.architect;
  const build = targets.build;
  if (build.builder === '@angular/build:application') {
    console.log('angular.json: already converted');
    return;
  }
  if (build.builder !== '@angular-builders/custom-webpack:browser') {
    fail(`angular.json: unexpected builder of "build": ${build.builder}`);
  }
  const old = build.options;
  const expect = {
    'customWebpackConfig.path': old.customWebpackConfig && old.customWebpackConfig.path,
    main: old.main,
    polyfills: old.polyfills,
    outputPath: old.outputPath,
    'server.options.main': targets.server && targets.server.options.main,
  };
  const wanted = {
    'customWebpackConfig.path': './webpack/webpack.browser.ts',
    main: 'src/main.browser.ts',
    polyfills: 'src/polyfills.ts',
    outputPath: 'dist/browser',
    'server.options.main': 'server.ts',
  };
  for (const [k, v] of Object.entries(wanted)) {
    if (expect[k] !== v) fail(`angular.json: expected ${k} = ${JSON.stringify(v)}, found ${JSON.stringify(expect[k])}`);
  }
  // What webpack/webpack.common.ts copied (CopyWebpackPlugin), in its order.
  const assets = [
    { glob: '**/*', input: 'node_modules/@fortawesome/fontawesome-free/webfonts', output: 'assets/fonts' },
    { glob: '**/*', input: 'src/assets', output: 'assets' },
    // src/assets/**/*.json5 as JSON with the content hash (assets.js)
    { glob: '**/*', input: '.esbuild-gen/assets', output: 'assets' },
    ...themesWithAssets().map((t) => ({ glob: '**/*', input: `src/themes/${t}/assets`, output: `assets/${t}` })),
    { glob: 'robots.txt.ejs', input: 'src', output: 'assets' },
  ];
  const options = {};
  for (const [k, v] of Object.entries(old)) {
    if (k === 'customWebpackConfig') continue;
    if (k === 'main') {
      options.browser = v;
      options.server = targets.server.options.main === 'server.ts' ? 'src/main.server.ts' : fail('server entry');
      options.ssr = { entry: 'server.ts' };
      // Upstream's webpack build prerendered nothing either.
      options.prerender = false;
      continue;
    }
    if (k === 'outputPath') {
      options.outputPath = 'dist';
      continue;
    }
    if (k === 'polyfills') {
      options.polyfills = [v];
      continue;
    }
    if (k === 'assets') {
      options.assets = assets;
      continue;
    }
    options[k] = v;
  }
  if (!fs.existsSync(src('src/main.server.ts'))) fail('src/main.server.ts not found');
  // Bootstrap and Font Awesome are imported by paths from the project root
  // ("node_modules/..."), as webpack's sass-loader includePaths allowed; the
  // deprecations are those of upstream's Sass (@import, Bootstrap 4), over
  // a thousand warnings otherwise.
  options.stylePreprocessorOptions = {
    includePaths: ['.'],
    sass: { silenceDeprecations: ['import', 'color-functions', 'mixed-decls', 'global-builtin'] },
  };
  // Written by assets.js before every build (EnvironmentPlugin in webpack).
  options.define = { 'process.env.languageHashes': '{}' };
  build.builder = '@angular/build:application';
  build.options = options;

  const dev = build.configurations.development;
  const prod = build.configurations.production;
  for (const k of ['buildOptimizer', 'vendorChunk']) {
    delete dev[k];
    delete prod[k];
  }
  delete prod.aot;
  // fonts: false keeps the dspace theme's Google Fonts @import as it is, for
  // appearance/post-build.js to point it at the bundled Nunito. The
  // application builder would otherwise download the font CSS at build time
  // and inline it with fonts.gstatic.com URLs (webpack only inlined fonts
  // linked from index.html, and there are none).
  if (prod.optimization !== true) fail(`angular.json: production optimization is ${JSON.stringify(prod.optimization)}, expected true`);
  prod.optimization = { scripts: true, styles: { minify: true, inlineCritical: true }, fonts: false };

  // The server configuration's fileReplacements are those of the browser
  // build, which now applies them to both.
  const serverProd = targets.server.configurations.production;
  if (JSON.stringify(serverProd.fileReplacements) !== JSON.stringify(prod.fileReplacements)) {
    fail('angular.json: the server build replaces other files than the browser build');
  }
  delete targets.server;
  delete targets['serve-ssr'];
  delete targets.prerender;

  const serve = targets.serve;
  if (serve.builder !== '@angular-builders/custom-webpack:dev-server') fail(`angular.json: unexpected builder of "serve": ${serve.builder}`);
  serve.builder = '@angular/build:dev-server';
  writeJson('angular.json', json);
  console.log(`angular.json: converted (theme assets: ${themesWithAssets().join(', ')})`);
}

// --------------------------------------------------------------- package.json

function convertPackageJson() {
  const pkg = readJson('package.json');
  const s = pkg.scripts;
  const want = {
    build: 'ng build --configuration development',
    'build:ssr': 'ng build --configuration production && ng run dspace-angular:server:production',
    'serve:ssr': 'node dist/server/main',
  };
  const done = {
    build: 'node scripts/iplweb-esbuild-assets.js && ng build --configuration development',
    'build:ssr': 'node scripts/iplweb-esbuild-assets.js && ng build --configuration production',
    'serve:ssr': 'node dist/server/server.mjs',
  };
  if (Object.keys(done).every((k) => s[k] === done[k])) {
    console.log('package.json: already converted');
  } else {
    for (const [k, v] of Object.entries(want)) {
      if (s[k] !== v) fail(`package.json: expected script ${k} = ${JSON.stringify(v)}, found ${JSON.stringify(s[k])}`);
      s[k] = done[k];
    }
    if (s['build:prod'] !== 'cross-env NODE_ENV=production npm run build:ssr') fail('package.json: unexpected build:prod script');
    writeJson('package.json', pkg);
    console.log('package.json: converted');
  }
  fs.copyFileSync(path.join(HERE, 'assets.js'), src('scripts/iplweb-esbuild-assets.js'));
}

// ------------------------------------------------------------------- tsconfig

const NG_DYNAMIC_FORMS = ['core', 'ui-ng-bootstrap'];

function convertTsconfig() {
  const rel = 'tsconfig.json';
  const text = fs.readFileSync(src(rel), 'utf8');
  const block = /,\s*"@ng-dynamic-forms\/core": \[\s*"node_modules\/@4science_ng-dynamic-forms\/core"\s*\],\s*"@ng-dynamic-forms\/ui-ng-bootstrap": \[\s*"node_modules\/@4science_ng-dynamic-forms\/ui-ng-bootstrap"\s*\]/;
  if (block.test(text)) {
    fs.writeFileSync(src(rel), text.replace(block, ''));
    console.log(`${rel}: @ng-dynamic-forms paths removed`);
  } else if (text.includes('@ng-dynamic-forms')) {
    fail(`${rel}: the @ng-dynamic-forms paths are not in the expected form`);
  } else {
    console.log(`${rel}: already converted`);
  }
  // The packages import each other as @ng-dynamic-forms/*: give them that name.
  const dir = src('node_modules/@ng-dynamic-forms');
  fs.mkdirSync(dir, { recursive: true });
  for (const name of NG_DYNAMIC_FORMS) {
    const target = `../@4science_ng-dynamic-forms/${name}`;
    if (!fs.existsSync(path.join(dir, target, 'package.json'))) fail(`node_modules/@4science_ng-dynamic-forms/${name} not installed`);
    const link = path.join(dir, name);
    let current = null;
    try {
      current = fs.readlinkSync(link);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e; // EINVAL: a real directory, not ours
    }
    if (current !== target) {
      fs.symlinkSync(target, link);
    }
  }
  console.log('node_modules/@ng-dynamic-forms/{core,ui-ng-bootstrap}: linked');

  // tsconfig.app.json now also compiles the SSR server (tsconfig.server.json
  // did). Parsed as JSON with comments/trailing commas tolerated by JSON5.
  const appRel = 'tsconfig.app.json';
  const JSON5 = require(require.resolve('json5', { paths: [root] }));
  const app = JSON5.parse(fs.readFileSync(src(appRel), 'utf8'));
  const files = ['src/main.server.ts', 'server.ts', 'src/esm-shims.server.ts'];
  if (files.every((f) => app.files.includes(f))) {
    console.log(`${appRel}: already converted`);
  } else {
    if (!app.files.includes('src/main.browser.ts')) fail(`${appRel}: src/main.browser.ts not in files`);
    app.files.push(...files.filter((f) => !app.files.includes(f)));
    const types = app.compilerOptions.types || [];
    if (!types.includes('node')) app.compilerOptions.types = ['node', ...types];
    writeJson(appRel, app);
    console.log(`${appRel}: converted`);
  }
}

// ----------------------------------------------------------------------- SCSS

const GLOBAL_IMPORTS = "@import 'src/styles/_variables.scss';\n@import 'src/styles/_mixins.scss';\n";

function convertScss() {
  const all = walk(src('src'), (p) => p.endsWith('.scss'));
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');

  // "~node_modules/x" (webpack's sass-loader) -> "node_modules/x" (includePaths ".")
  let tilde = 0;
  for (const file of all) {
    const text = fs.readFileSync(file, 'utf8');
    const out = text.replace(/(@import\s+['"])~node_modules\//g, '$1node_modules/');
    if (out !== text) {
      fs.writeFileSync(file, out);
      tilde++;
    }
  }
  if (all.some((f) => /['"]~/.test(fs.readFileSync(f, 'utf8').match(/@import[^;]*/g)?.join('') || ''))) {
    fail('an SCSS @import with "~" is left (not "~node_modules/")');
  }
  console.log(`SCSS: "~node_modules/" imports fixed in ${tilde} file(s)`);

  // Font Awesome's fonts: webpack left the URL "^assets/fonts" alone (copied
  // there by CopyWebpackPlugin). The application builder has no "^"; with
  // Font Awesome's own default path, relative to its SCSS files, it bundles
  // the fonts from node_modules (media/, hashed, URLs relative to the
  // stylesheet: they work under any base href).
  patch('src/styles/_bootstrap_variables.scss', [
    ['$fa-font-path: "^assets/fonts" !default;\n',
      `// ${MARK}: Font Awesome's default, bundled (no "^" in the application builder)\n` +
      '$fa-font-path: "../webfonts" !default;\n'],
  ]);

  // sass-resources-loader (webpack.common.ts) prepended _variables.scss and
  // _mixins.scss to every stylesheet it compiled except _variables.scss,
  // _exposed_variables.scss and src/themes/*/styles/**. It compiled only the
  // stylesheets webpack loaded: the component styles, and the global ones in
  // angular.json other than the themes' (startup.scss, base-theme.scss);
  // partials (_*.scss) only through their importers.
  const themeStyles = /^src\/themes\/[^/]+\/styles\//;
  const targets = all.filter((f) => {
    const r = rel(f);
    if (path.basename(f).startsWith('_')) return false;
    if (themeStyles.test(r)) return false;
    if (r.startsWith('src/styles/')) return r === 'src/styles/base-theme.scss' || r === 'src/styles/startup.scss';
    return true;
  });
  if (targets.length < 100) fail(`only ${targets.length} component stylesheets found`);
  let added = 0;
  for (const file of targets) {
    const text = fs.readFileSync(file, 'utf8');
    if (text.startsWith(GLOBAL_IMPORTS)) continue;
    fs.writeFileSync(file, GLOBAL_IMPORTS + text);
    added++;
  }
  console.log(`SCSS: global variables and mixins imported in ${added} of ${targets.length} stylesheets`);
}

// ------------------------------------------------------------- themed imports

function convertThemedImports() {
  // `import(\`../../themes/${themeName}/app/x/x.component\`)`: webpack built a
  // context module with extension resolution; esbuild turns the template into
  // a glob over the file names as they are, so without ".ts" no theme
  // override is bundled (the build passes, SSR fails with "Module not found
  // in bundle"). Spec files are not part of the build.
  const files = walk(src('src'), (p) => p.endsWith('.ts') && !p.endsWith('.spec.ts'));
  const re = /import\((\(?)`([^`]*\$\{[^`]*?)`(\)?)\)/g;
  let changed = 0;
  let already = 0;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    if (!text.includes('${')) continue;
    let n = 0;
    const out = text.replace(re, (m, open, body, close) => {
      if (body.endsWith('.ts')) {
        already++;
        return m;
      }
      if (!/\/themes\/\$\{/.test(body)) {
        fail(`${path.relative(root, file)}: a template import that is not a themed one: ${m}`);
      }
      n++;
      return `import(${open}\`${body}.ts\`${close})`;
    });
    if (n) {
      fs.writeFileSync(file, out);
      changed++;
    }
  }
  if (changed + already < 100) fail(`only ${changed + already} themed imports found`);
  console.log(`themed imports: ".ts" added in ${changed} file(s)` + (already ? ` (${already} already had it)` : ''));

  patch('src/app/shared/theme-support/themed.component.ts', [
    ['  from as fromPromise,\n', '  defer,\n  from as fromPromise,\n'],
    ['      return fromPromise(this.importThemedComponent(themeName)).pipe(\n',
      `      // ${MARK}: the glob import throws synchronously for a theme without this component\n` +
      '      return defer(() => this.importThemedComponent(themeName)).pipe(\n'],
  ]);
}

// ------------------------------------------------------------------ SSR server

function convertServer() {
  fs.copyFileSync(path.join(HERE, 'esm-shims.server.ts'), src('src/esm-shims.server.ts'));
  patch('server.ts', [
    ["import 'reflect-metadata';\nimport 'zone.js/node';\n",
      `// ${MARK}: __dirname/__filename for bundled CommonJS modules, before anything else\n` +
      "import './src/esm-shims.server';\nimport 'reflect-metadata';\nimport 'zone.js/node';\n"],
    // An ES module namespace is not callable.
    ["import * as morgan from 'morgan';\n", "import morgan from 'morgan';\n"],
    ["import * as compression from 'compression';\n", "import compression from 'compression';\n"],
    ["import { join } from 'path';\n",
      "import { join } from 'path';\nimport { resolve as iplwebResolve } from 'path';\nimport { fileURLToPath as iplwebFileURLToPath } from 'url';\n"],
    // The application builder names the browser index index.csr.html when SSR is on.
    ["const indexHtml = join(DIST_FOLDER, 'index.html');\n", "const indexHtml = join(DIST_FOLDER, 'index.csr.html');\n"],
    ["new ServerHashedFileMapping(DIST_FOLDER, 'index.html');\n", "new ServerHashedFileMapping(DIST_FOLDER, 'index.csr.html');\n"],
    // Start when run as `node dist/server/server.mjs` or by PM2 (whose
    // container imports the module, so process.argv[1] is PM2's own script).
    ['declare const __non_webpack_require__: NodeRequire;\n' +
      'const mainModule = __non_webpack_require__.main;\n' +
      "const moduleFilename = (mainModule && mainModule.filename) || '';\n" +
      "if (moduleFilename === __filename || moduleFilename.includes('iisnode')) {\n",
    'const iplwebThisFile = iplwebFileURLToPath(import.meta.url);\n' +
      'const iplwebStartedAs = [process.argv[1], process.env.pm_exec_path].filter(Boolean);\n' +
      "if (iplwebStartedAs.some((p) => iplwebResolve(p) === iplwebThisFile || p.includes('iisnode'))) {\n"],
  ]);
  patch('src/modules/app/server-app.config.ts', [
    ["  return new TranslateServerLoader(transferState, 'dist/server/assets/i18n/', '.json');\n",
      `  // ${MARK}: the assets are only in dist/browser\n` +
      "  return new TranslateServerLoader(transferState, 'dist/browser/assets/i18n/', '.json');\n"],
  ]);
}

// -------------------------------------------------------- CommonJS interop

function convertCommonJsImports() {
  // Orejime (the cookie consent dialog) is a UMD bundle whose module.exports
  // is { __esModule, default: { init } }. webpack's lazy import gave the
  // service an object with init(); esbuild's gives { default: module.exports },
  // so init was undefined ("TypeError: ... is not a function") and the dialog
  // never opened. Take the object that has init(), whichever level it is.
  patch('src/app/core/cookies/browser-orejime.service.ts', [
    ["    factory: async () => (await import('orejime/dist/orejime')),\n",
      `    // ${MARK}: the CommonJS bundle's init() is one or two "default"s down\n` +
      '    factory: async () => {\n' +
      "      const orejime: any = await import('orejime/dist/orejime');\n" +
      "      const found = [orejime, orejime?.default, orejime?.default?.default].find((m) => typeof m?.init === 'function');\n" +
      "      if (!found) {\n        throw new Error('orejime/dist/orejime: no init() found');\n      }\n" +
      '      return found;\n' +
      '    },\n'],
  ]);
}

try {
  checkWebpackConfig();
  convertAngularJson();
  convertPackageJson();
  convertTsconfig();
  convertScss();
  convertThemedImports();
  convertServer();
  convertCommonJsImports();
} catch (e) {
  if (!(e instanceof ConvertError)) throw e;
  console.error(`esbuild/convert.js: ${e.message}`);
  process.exit(1);
}
