// Build-time step of the appearance designer (docs/appearance.md), run in the
// image build after the overlay is copied:
//
//   1. patch upstream files to register the runtime parts (each patch checks
//      the text it expects and fails the build if upstream changed):
//        src/app/app.config.ts           provideAppearance()
//        src/app/app.menus.ts            "Appearance" in the admin menu
//        src/app/admin/admin-routes.ts   /admin/appearance
//        server.ts                       seed theme + POST /appearance-api/imitate
//        header components (dspace, base, custom)  light/dark switch
//        menu links, admin sidebar links  class "ap-current" on the current page
//        language and log-in drop-downs   placements that fit the window
//      (the dspace theme's Google Fonts import is replaced after the build,
//      in the built CSS: post-build.js)
//   2. merge i18n/<lang>.json5 into src/assets/i18n/<lang>.json5;
//   3. copy the bundled fonts (Latin + Latin Extended, OFL) to
//      src/assets/appearance/fonts/ and write one stylesheet per font;
//   4. bundle the CSS editor (CodeMirror 6) to src/assets/appearance/vendor/.
//
// Usage: node build.js <dspace-angular source dir>
// Dependencies: npm ci in this directory (package.json).
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root) {
  console.error('usage: node build.js <source dir>');
  process.exit(2);
}
const HERE = __dirname;
const MARK = 'dspace-iplweb: appearance';
const src = (rel) => path.join(root, rel);
const modules = path.join(HERE, 'node_modules');

function patch(rel, edits) {
  const file = src(rel);
  let text = fs.readFileSync(file, 'utf8');
  if (text.includes(MARK)) {
    console.log(`${rel}: already patched`);
    return;
  }
  for (const [anchor, replacement] of edits) {
    if (text.split(anchor).length !== 2) {
      throw new Error(`${rel}: expected exactly one occurrence of ${JSON.stringify(anchor)}`);
    }
    text = text.replace(anchor, replacement);
  }
  fs.writeFileSync(file, text);
  console.log(`${rel}: patched`);
}

// ------------------------------------------------------------------ patches

patch('src/app/app.config.ts', [
  ["import { MENUS } from './app.menus';\n",
    "import { MENUS } from './app.menus';\n" +
    `// ${MARK}\nimport { provideAppearance } from './appearance/appearance.providers';\n`],
  ['    provideCore(),\n', '    provideCore(),\n    provideAppearance(),\n'],
]);

patch('src/app/app.menus.ts', [
  ["import { buildMenuStructure } from './shared/menu/menu.structure';\n",
    `// ${MARK}\nimport { AppearanceMenuProvider } from './appearance/appearance.menu';\n` +
    "import { buildMenuStructure } from './shared/menu/menu.structure';\n"],
  ['    EditCMSMetadataMenuProvider,\n    EditUserAgreementMenuProvider,\n',
    '    EditCMSMetadataMenuProvider,\n    AppearanceMenuProvider,\n    EditUserAgreementMenuProvider,\n'],
]);

patch('src/app/admin/admin-routes.ts', [
  ["import { i18nBreadcrumbResolver } from '@dspace/core/breadcrumbs/i18n-breadcrumb.resolver';\n",
    "import { i18nBreadcrumbResolver } from '@dspace/core/breadcrumbs/i18n-breadcrumb.resolver';\n\n" +
    `// ${MARK}\nimport { AppearanceDesignerComponent } from '../appearance/designer/appearance-designer.component';\n`],
  ["  {\n    path: 'edit-user-agreement',\n",
    "  {\n    path: 'appearance',\n    resolve: { breadcrumb: i18nBreadcrumbResolver },\n" +
    "    component: AppearanceDesignerComponent,\n" +
    "    data: { title: 'admin.appearance.title', breadcrumbKey: 'admin.appearance' },\n  },\n" +
    "  {\n    path: 'edit-user-agreement',\n"],
]);

patch('server.ts', [
  ["import { logStartupMessage } from './startup-message';\n",
    "import { logStartupMessage } from './startup-message';\n" +
    `// ${MARK}\nimport { registerAppearance } from './src/appearance-server/register';\n`],
  ["  router.get('*', cacheCheck, ngApp);\n",
    "  registerAppearance(router, REST_BASE_URL);\n\n  router.get('*', cacheCheck, ngApp);\n"],
]);

// Light/dark switch for visitors, next to the language menu (the dspace
// theme's header and the base one, also used by the custom theme).
const TOGGLE_TAG = `<!-- ${MARK} --><ds-appearance-mode-toggle></ds-appearance-mode-toggle>`;
patch('src/themes/dspace/app/header/header.component.html', [
  ['<ds-lang-switch></ds-lang-switch>\n', `<ds-lang-switch></ds-lang-switch>\n        ${TOGGLE_TAG}\n`],
]);
patch('src/themes/dspace/app/header/header.component.ts', [
  ["import { ThemedLangSwitchComponent } from 'src/app/shared/lang-switch/themed-lang-switch.component';\n",
    "import { ThemedLangSwitchComponent } from 'src/app/shared/lang-switch/themed-lang-switch.component';\n\n" +
    `// ${MARK}\nimport { AppearanceModeToggleComponent } from '../../../../app/appearance/mode-toggle.component';\n`],
  ['  imports: [\n    AsyncPipe,\n', '  imports: [\n    AppearanceModeToggleComponent,\n    AsyncPipe,\n'],
]);
patch('src/app/header/header.component.html', [
  ['<ds-lang-switch></ds-lang-switch>\n', `<ds-lang-switch></ds-lang-switch>\n          ${TOGGLE_TAG}\n`],
]);
// The custom theme's header reuses the base template: it needs the import too.
patch('src/themes/custom/app/header/header.component.ts', [
  ["import { ThemedLangSwitchComponent } from 'src/app/shared/lang-switch/themed-lang-switch.component';\n",
    "import { ThemedLangSwitchComponent } from 'src/app/shared/lang-switch/themed-lang-switch.component';\n\n" +
    `// ${MARK}\nimport { AppearanceModeToggleComponent } from '../../../../app/appearance/mode-toggle.component';\n`],
  ['  imports: [\n    AsyncPipe,\n', '  imports: [\n    AppearanceModeToggleComponent,\n    AsyncPipe,\n'],
]);
patch('src/app/header/header.component.ts', [
  ["import { ContextHelpToggleComponent } from './context-help-toggle/context-help-toggle.component';\n",
    "import { ContextHelpToggleComponent } from './context-help-toggle/context-help-toggle.component';\n" +
    `// ${MARK}\nimport { AppearanceModeToggleComponent } from '../appearance/mode-toggle.component';\n`],
  ['  imports: [\n    AsyncPipe,\n', '  imports: [\n    AppearanceModeToggleComponent,\n    AsyncPipe,\n'],
]);

// Current page in the menus: menu links (top menu, its drop-downs, admin
// sidebar sub-items) and the admin sidebar's top-level links get the class
// "ap-current" and aria-current="page" when their route is active, so the
// theme can mark where the visitor is (upstream marks nothing).
const CURRENT = '\n   routerLinkActive="ap-current"\n   ariaCurrentWhenActive="page"';
patch('src/app/shared/menu/menu-item/link-menu-item.component.html', [
  ['<a class="ds-menu-item" role="menuitem"\n', `<!-- ${MARK}: routerLinkActive -->\n<a class="ds-menu-item" role="menuitem"\n`],
  ['   [routerLink]="getRouterLink()"', `   [routerLink]="getRouterLink()"${CURRENT}`],
]);
patch('src/app/admin/admin-sidebar/admin-sidebar-section/admin-sidebar-section.component.html', [
  ['<div>\n  <a class="sidebar-section-wrapper"\n', `<!-- ${MARK}: routerLinkActive -->\n<div>\n  <a class="sidebar-section-wrapper"\n`],
  ['     [routerLink]="itemModel.link"', `     [routerLink]="itemModel.link"${CURRENT.replace(/\n {3}/g, '\n     ')}`],
]);
for (const rel of ['src/app/shared/menu/menu-item/link-menu-item.component.ts',
  'src/app/admin/admin-sidebar/admin-sidebar-section/admin-sidebar-section.component.ts']) {
  patch(rel, [
    ['  RouterLink,\n} from \'@angular/router\';\n', `  RouterLink,\n  RouterLinkActive, // ${MARK}\n} from '@angular/router';\n`],
    ['    RouterLink,\n    TranslateModule,\n', '    RouterLink,\n    RouterLinkActive,\n    TranslateModule,\n'],
  ]);
}

// Header drop-downs (language, log in, user menu) open where there is room:
// upstream fixes them to "bottom-right", which is cut off when the menu is at
// the bottom of the window or in a side column. Popper flips through the list.
const PLACEMENT = 'placement="bottom-end bottom-start top-end top-start"';
patch('src/app/shared/lang-switch/lang-switch.component.html', [
  ['<div ngbDropdown class="navbar-nav" display="dynamic" placement="bottom-right">',
    `<!-- ${MARK}: placement -->\n  <div ngbDropdown class="navbar-nav" display="dynamic" ${PLACEMENT}>`],
]);
patch('src/app/shared/auth-nav-menu/auth-nav-menu.component.html', [
  ['<div ngbDropdown #loginDrop="ngbDropdown" display="dynamic" placement="bottom-right"',
    `<!-- ${MARK}: placement -->\n        <div ngbDropdown #loginDrop="ngbDropdown" display="dynamic" ${PLACEMENT}`],
  ['<div ngbDropdown #loggedInDrop="ngbDropdown" display="dynamic" placement="bottom-right"',
    `<div ngbDropdown #loggedInDrop="ngbDropdown" display="dynamic" ${PLACEMENT}`],
]);

// --------------------------------------------------------------------- i18n

const JSON5 = require(require.resolve('json5', { paths: [root] }));
for (const file of fs.readdirSync(path.join(HERE, 'i18n'))) {
  const m = /^([\w-]+)\.json5$/.exec(file);
  if (!m) continue;
  const target = src(`src/assets/i18n/${m[1]}.json5`);
  const base = JSON5.parse(fs.readFileSync(target, 'utf8'));
  const add = JSON5.parse(fs.readFileSync(path.join(HERE, 'i18n', file), 'utf8'));
  Object.assign(base, add);
  fs.writeFileSync(target, JSON.stringify(base, null, 2) + '\n');
  console.log(`${target}: ${Object.keys(add).length} appearance strings`);
}

// -------------------------------------------------------------------- fonts

const fontsTs = fs.readFileSync(src('src/app/appearance/engine/fonts.ts'), 'utf8');
const block = fontsTs.split('// BEGIN FONTS JSON')[1].split('// END FONTS JSON')[0];
const FONTS = JSON.parse(block.slice(block.indexOf('= [') + 2, block.lastIndexOf(']') + 1));
const outDir = src('src/assets/appearance/fonts');
fs.mkdirSync(path.join(outDir, 'files'), { recursive: true });
fs.mkdirSync(path.join(outDir, 'LICENSES'), { recursive: true });

/** @font-face blocks of the Latin and Latin Extended subsets of a fontsource stylesheet. */
function latinFaces(cssFile) {
  if (!fs.existsSync(cssFile)) return [];
  const css = fs.readFileSync(cssFile, 'utf8');
  return [...css.matchAll(/@font-face\s*{[^}]*}/g)].map((m) => m[0])
    .filter((face) => /url\(\.\/files\/[^)]*-latin(-ext)?-[^)]*\.woff2\)/.test(face));
}

let fontCount = 0;
for (const font of FONTS) {
  if (!font.pkg) continue;
  const name = font.pkg.slice(0, font.pkg.lastIndexOf('@'));
  const dir = path.join(modules, name);
  const normal = latinFaces(path.join(dir, 'wght.css'));
  const faces = [...(normal.length ? normal : latinFaces(path.join(dir, 'index.css'))), ...latinFaces(path.join(dir, 'wght-italic.css'))];
  if (!faces.length) throw new Error(`${name}: no Latin @font-face rules found`);
  const out = faces.map((face) => {
    if (!face.includes(`'${font.family}'`)) throw new Error(`${name}: expected font-family '${font.family}'`);
    return face.replace(/url\(\.\/files\/([^)]+)\)/g, (_m, file) => {
      fs.copyFileSync(path.join(dir, 'files', file), path.join(outDir, 'files', file));
      return `url(files/${file})`;
    });
  });
  fs.writeFileSync(path.join(outDir, `${font.id}.css`), `/* ${font.label}: ${name}, SIL Open Font License (LICENSES/${font.id}.txt) */\n${out.join('\n')}\n`);
  fs.copyFileSync(path.join(dir, 'LICENSE'), path.join(outDir, 'LICENSES', `${font.id}.txt`));
  if (font.id === 'nunito') {
    // Same files under the family name the dspace theme uses ('Nunito').
    fs.writeFileSync(path.join(outDir, 'nunito-legacy.css'),
      out.map((face) => face.replace(`'${font.family}'`, "'Nunito'")).join('\n') + '\n');
  }
  fontCount++;
}
console.log(`fonts: ${fontCount} families copied to ${outDir}`);

// --------------------------------------------------------------- CSS editor

const esbuild = require(require.resolve('esbuild', { paths: [HERE] }));
const vendor = src('src/assets/appearance/vendor/codemirror.js');
esbuild.buildSync({
  entryPoints: [path.join(HERE, 'codemirror-entry.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  outfile: vendor,
  nodePaths: [modules],
  legalComments: 'eof',
  logLevel: 'warning',
});
console.log(`CSS editor: ${vendor} (${Math.round(fs.statSync(vendor).size / 1024)} kB)`);
