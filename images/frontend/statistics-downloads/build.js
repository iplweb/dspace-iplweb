// Build-time step of the file downloads report (docs/statistics-downloads.md; code in
// overlay src/app/iplweb-statistics-downloads), run in the image build after
// the overlay is copied:
//
//   1. patch upstream files (each patch checks the text it expects and fails
//      the build if upstream changed):
//        src/app/statistics-page/statistics-page-routes.ts   /statistics/downloads, .../items/:id
//        src/app/app.menus.ts                                 "File downloads" in the admin menu
//        src/app/statistics-page/statistics-page/statistics-page.component.html
//                                                             the link under the heading
//        the four statistics page components, base and custom theme
//                                                             (the link's component in their imports)
//   2. merge i18n/<lang>.json5 into src/assets/i18n/<lang>.json5.
//
// Usage: node build.js <dspace-angular source dir>
// No dependencies of its own (json5 comes from the dspace-angular tree).
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root) {
  console.error('usage: node build.js <source dir>');
  process.exit(2);
}
const HERE = __dirname;
const MARK = 'dspace-iplweb: statistics downloads';
const src = (rel) => path.join(root, rel);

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
    text = text.replace(anchor, () => replacement);
  }
  fs.writeFileSync(file, text);
  console.log(`${rel}: patched`);
}

// ------------------------------------------------------------------ route
// A child of the repository's statistics route, so the breadcrumb is
// "Statistics > File downloads" and upstream's statisticsAdministratorGuard
// applies too (the route adds siteAdministratorGuard).

patch('src/app/statistics-page/statistics-page-routes.ts', [
  ["import { itemResolver } from '../item-page/item.resolver';\n",
    "import { itemResolver } from '../item-page/item.resolver';\n" +
    `// ${MARK}\nimport { DOWNLOADS_ITEM_ROUTE, DOWNLOADS_ROUTE } from '../iplweb-statistics-downloads/downloads-routes';\n`],
  ["      {\n        path: '',\n        component: ThemedSiteStatisticsPageComponent,\n      },\n",
    "      {\n        path: '',\n        component: ThemedSiteStatisticsPageComponent,\n      },\n" +
    `      // ${MARK} (src/app/iplweb-statistics-downloads)\n      DOWNLOADS_ROUTE,\n      DOWNLOADS_ITEM_ROUTE,\n`],
]);

// ------------------------------------------------------------------- menu

patch('src/app/app.menus.ts', [
  ["import { MenuID } from './shared/menu/menu-id.model';\n",
    "import { MenuID } from './shared/menu/menu-id.model';\n" +
    `// ${MARK}\nimport { StatisticsDownloadsMenuProvider } from './iplweb-statistics-downloads/downloads.menu';\n`],
  ['    CreateReportMenuProvider,\n', '    CreateReportMenuProvider,\n    StatisticsDownloadsMenuProvider,\n'],
]);

// --------------------------------------------------- link on the statistics pages

patch('src/app/statistics-page/statistics-page/statistics-page.component.html', [
  ["        {{ 'statistics.header' | translate: { scope: getName(scope) } }}\n      </h1>\n    }\n",
    "        {{ 'statistics.header' | translate: { scope: getName(scope) } }}\n      </h1>\n    }\n" +
    `    <!-- ${MARK} -->\n    <ds-iplweb-downloads-link [scope]="scope"></ds-iplweb-downloads-link>\n`],
]);

for (const kind of ['site', 'item', 'collection', 'community']) {
  for (const [dir, from, tableFrom] of [
    ['src/app', '../../iplweb-statistics-downloads/downloads-link.component', '../statistics-table/statistics-table.component'],
    ['src/themes/custom/app', '../../../../../app/iplweb-statistics-downloads/downloads-link.component',
      '../../../../../app/statistics-page/statistics-table/statistics-table.component'],
  ]) {
    const tableImport = `import { StatisticsTableComponent } from '${tableFrom}';\n`;
    patch(`${dir}/statistics-page/${kind}-statistics-page/${kind}-statistics-page.component.ts`, [
      [tableImport, `// ${MARK}\nimport { DownloadsLinkComponent } from '${from}';\n` + tableImport],
      ['    StatisticsTableComponent,\n', '    DownloadsLinkComponent,\n    StatisticsTableComponent,\n'],
    ]);
  }
}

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
  console.log(`${target}: ${Object.keys(add).length} statistics downloads strings`);
}
