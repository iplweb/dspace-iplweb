// Build-time step of the news pages ("Aktualności", docs/news.md; code in
// overlay src/app/iplweb-news), run in the image build after the overlay is
// copied (and after the appearance step: the anchors below are upstream text
// that step leaves in place):
//
//   1. patch upstream files (each patch checks the text it expects and fails
//      the build if upstream changed):
//        src/app/app-routes.ts                    /news, /news/<slug>
//        src/app/app.menus.ts                     "News" in the admin menu
//        src/app/admin/admin-routes.ts            /admin/news
//        src/app/home-page/home-page.component.html  the home page block
//        src/app/home-page/home-page.component.ts    (and the custom theme's)
//        src/config/homepage-config.interface.ts  homePage.news.pageSize
//        src/config/default-app-config.ts         its default (5)
//        config/config.example.yml                its documentation (the
//                                                 configurator reads this file)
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
const MARK = 'dspace-iplweb: news';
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

// ------------------------------------------------------------------ routes

patch('src/app/app-routes.ts', [
  ["import { homePageResolver } from './home-page/home-page.resolver';\n",
    "import { homePageResolver } from './home-page/home-page.resolver';\n" +
    `// ${MARK}\nimport { i18nBreadcrumbResolver } from '@dspace/core/breadcrumbs/i18n-breadcrumb.resolver';\n`],
  ["      {\n        path: 'community-list',\n",
    `      // ${MARK}: archive and single items (src/app/iplweb-news)\n` +
    "      {\n        path: 'news',\n" +
    "        loadChildren: () => import('./iplweb-news/news-routes')\n          .then((m) => m.ROUTES),\n" +
    "        resolve: { breadcrumb: i18nBreadcrumbResolver },\n" +
    "        data: { breadcrumbKey: 'iplweb.news' },\n" +
    "        canActivate: [endUserAgreementCurrentUserGuard],\n      },\n" +
    "      {\n        path: 'community-list',\n"],
]);

patch('src/app/app.menus.ts', [
  ["import { MenuID } from './shared/menu/menu-id.model';\n",
    "import { MenuID } from './shared/menu/menu-id.model';\n" +
    `// ${MARK}\nimport { NewsMenuProvider } from './iplweb-news/news.menu';\n`],
  // before "Site texts"; the appearance step anchors on the lines after it
  ['    EditCMSMetadataMenuProvider,\n', '    NewsMenuProvider,\n    EditCMSMetadataMenuProvider,\n'],
]);
// Each of our admin menu entries is listed exactly once (this step runs after
// the appearance step, which patches the same list).
{
  const menus = fs.readFileSync(src('src/app/app.menus.ts'), 'utf8');
  for (const provider of ['NewsMenuProvider', 'AppearanceMenuProvider']) {
    const listed = menus.split(`    ${provider},\n`).length - 1;
    if (listed > 1) {
      throw new Error(`src/app/app.menus.ts: ${provider} listed ${listed} times`);
    }
  }
}

patch('src/app/admin/admin-routes.ts', [
  ["import { AdminEditCmsMetadataComponent } from './admin-edit-cms-metadata/admin-edit-cms-metadata.component';\n",
    "import { AdminEditCmsMetadataComponent } from './admin-edit-cms-metadata/admin-edit-cms-metadata.component';\n" +
    `// ${MARK}\nimport { NewsAdminComponent } from '../iplweb-news/admin/news-admin.component';\n`],
  ["  {\n    path: 'edit-cms-metadata',\n",
    "  {\n    path: 'news',\n    resolve: { breadcrumb: i18nBreadcrumbResolver },\n" +
    "    component: NewsAdminComponent,\n" +
    "    data: { title: 'admin.iplweb-news.title', breadcrumbKey: 'admin.iplweb-news' },\n  },\n" +
    "  {\n    path: 'edit-cms-metadata',\n"],
]);

// --------------------------------------------------------------- home page

// The block goes after the search box, before the community list and the
// recent submissions (inside the template the "Discover filters" layout uses
// too). It renders nothing when there is no news.
patch('src/app/home-page/home-page.component.html', [
  ['  <ds-top-level-community-list></ds-top-level-community-list>\n',
    `  <!-- ${MARK} -->\n  <ds-iplweb-news-home></ds-iplweb-news-home>\n` +
    '  <ds-top-level-community-list></ds-top-level-community-list>\n'],
]);

// The base home page and the custom theme's (which reuses the base template).
for (const [rel, from] of [
  ['src/app/home-page/home-page.component.ts', '../iplweb-news/news-home.component'],
  ['src/themes/custom/app/home-page/home-page.component.ts', '../../../../app/iplweb-news/news-home.component'],
]) {
  patch(rel, [
    ["import { TranslateModule } from '@ngx-translate/core';\n",
      "import { TranslateModule } from '@ngx-translate/core';\n" +
      `// ${MARK}\nimport { NewsHomeComponent } from '${from}';\n`],
    ['    MarkdownViewerComponent,\n', '    MarkdownViewerComponent,\n    NewsHomeComponent,\n'],
  ]);
}

// ----------------------------------------------------------------- setting

patch('src/config/homepage-config.interface.ts', [
  ['  showDiscoverFilters: boolean;\n',
    '  showDiscoverFilters: boolean;\n\n' +
    `  /** ${MARK}: items in the home page news block; 0 hides the block */\n` +
    '  news?: {\n    pageSize: number;\n  };\n'],
]);

patch('src/config/default-app-config.ts', [
  ['    showDiscoverFilters: false,\n  };\n',
    '    showDiscoverFilters: false,\n' +
    `    // ${MARK}: items in the home page news block; 0 hides the block\n` +
    '    news: {\n      pageSize: 5,\n    },\n  };\n'],
]);

patch('config/config.example.yml', [
  ['  # Enable or disable the Discover filters on the homepage\n  showDiscoverFilters: false\n',
    '  # Enable or disable the Discover filters on the homepage\n  showDiscoverFilters: false\n' +
    `  # ${MARK}\n` +
    '  news:\n' +
    '    # Number of news items shown on the home page (latest, pinned first); 0 hides the news block.\n' +
    '    # The items are edited by administrators in Administration > News; all of them are at /news.\n' +
    '    pageSize: 5\n'],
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
  console.log(`${target}: ${Object.keys(add).length} news strings`);
}
