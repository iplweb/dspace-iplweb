// Build-time step of the follow button and the RSS icon setting
// (docs/follow.md; code in overlay src/app/iplweb-follow), run in the image
// build after the overlay is copied:
//
//   1. patch upstream files (each patch checks the text it expects and fails
//      the build if upstream changed):
//        src/app/community-page/community-page.component.html
//        src/app/collection-page/collection-page.component.html
//            the "Follow" button in front of the edit menu next to the title
//            (and, when the share button is built too, in front of "Share",
//            which sits inside the edit menu's element)
//        src/app/{community,collection}-page/*.component.ts and the same in
//        src/themes/custom/app/: the component import
//        src/app/shared/rss-feed/rss.component.{html,ts}
//            follow.rssIcon hides upstream's RSS icon (the component, and so
//            the feed <link> tags of the page head, stay); its head links are
//            marked and removed by that mark, so the follow button's links
//            survive, and it adds none where the follow button already has
//        src/config/app-config.interface.ts       follow.enabled, follow.rssIcon
//        src/config/default-app-config.ts         their defaults (true, false)
//        config/config.example.yml                their documentation (the
//                                                 configurator reads this file)
//   2. merge i18n/<lang>.json5 into src/assets/i18n/<lang>.json5.
//
// Independent of share/build.js (which rewrites dso-edit-menu.component.html):
// either can run first, or alone.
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
const MARK = 'dspace-iplweb: follow';
const src = (rel) => path.join(root, rel);

// edits: [anchor, replacement, count = 1]; the anchor must occur exactly
// `count` times, and every occurrence is replaced.
function patch(rel, edits) {
  const file = src(rel);
  let text = fs.readFileSync(file, 'utf8');
  if (text.includes(MARK)) {
    console.log(`${rel}: already patched`);
    return;
  }
  for (const [anchor, replacement, count = 1] of edits) {
    const found = text.split(anchor).length - 1;
    if (found !== count) {
      throw new Error(`${rel}: expected ${count} occurrence(s) of ${JSON.stringify(anchor)}, found ${found}`);
    }
    text = text.split(anchor).join(replacement);
  }
  fs.writeFileSync(file, text);
  console.log(`${rel}: patched`);
}

// ------------------------------------------------------------ the button

// In the title row (d-flex: header, then the edit menu). The share button
// lives inside ds-dso-edit-menu's own template, so "Follow" lands in front
// of it whether or not share/build.js ran.
for (const [page, dso, indent] of [
  ['community', 'communityPayload', '            '],
  ['collection', 'collection', '              '],
]) {
  patch(`src/app/${page}-page/${page}-page.component.html`, [
    [`${indent}<ds-dso-edit-menu></ds-dso-edit-menu>\n`,
      `${indent}<!-- ${MARK} (src/app/iplweb-follow) -->\n` +
      `${indent}<ds-iplweb-follow-button class="ms-1" [dso]="${dso}"></ds-iplweb-follow-button>\n` +
      `${indent}<ds-dso-edit-menu></ds-dso-edit-menu>\n`],
  ]);
  for (const [rel, app] of [
    [`src/app/${page}-page/${page}-page.component.ts`, '..'],
    [`src/themes/custom/app/${page}-page/${page}-page.component.ts`, '../../../../app'],
  ]) {
    const imp = `import { DsoEditMenuComponent } from '${app}/shared/dso-page/dso-edit-menu/dso-edit-menu.component';\n`;
    patch(rel, [
      [imp, imp + `// ${MARK}\nimport { FollowButtonComponent } from '${app}/iplweb-follow/follow-button.component';\n`],
      ['    DsoEditMenuComponent,\n', '    DsoEditMenuComponent,\n    FollowButtonComponent,\n'],
    ]);
  }
}

// --------------------------------------------------------------- RSS icon

patch('src/app/shared/rss-feed/rss.component.html', [
  ['@if ((isEnabled$ | async) && (isActivated$ | async)) {\n',
    `<!-- ${MARK}: follow.rssIcon shows the icon; the feed links of the page head do not depend on it -->\n` +
    '@if (iplwebShowIcon && (isEnabled$ | async) && (isActivated$ | async)) {\n'],
]);

patch('src/app/shared/rss-feed/rss.component.ts', [
  ["import { SearchConfigurationService } from '../search/search-configuration.service';\n",
    "import { SearchConfigurationService } from '../search/search-configuration.service';\n" +
    `// ${MARK}\n` +
    "import { DOCUMENT as IPLWEB_DOCUMENT, inject as iplwebInject } from '@angular/core';\n" +
    "import { APP_CONFIG as IPLWEB_APP_CONFIG } from '@dspace/config/app-config.interface';\n" +
    "import { FEED_LINK_ATTR, followSettings, RSS_LINK_ATTR } from '../../iplweb-follow/follow.model';\n"],
  ['  @Input() sortConfig?: SortOptions;\n',
    '  @Input() sortConfig?: SortOptions;\n' +
    `  /** ${MARK}: the icon only with follow.rssIcon (default off); the feeds stay */\n` +
    '  readonly iplwebShowIcon = followSettings(iplwebInject(IPLWEB_APP_CONFIG, { optional: true })).rssIcon;\n' +
    '  private readonly iplwebDocument = iplwebInject(IPLWEB_DOCUMENT);\n'],
  // only its own links (the follow button's stay)
  ['this.linkHeadService.removeTag("rel=\'alternate\'");', 'this.linkHeadService.removeTag(RSS_LINK_ATTR);', 2],
  ['  addLinks(route: string): void {\n',
    '  addLinks(route: string): void {\n' +
    '    // a community or collection page has the feed of the follow button\n' +
    "    if (this.iplwebDocument?.head?.querySelector('link[' + FEED_LINK_ATTR + ']')) {\n" +
    '      return;\n' +
    '    }\n'],
  ["      rel: 'alternate',\n      title: 'Sitewide Atom feed',\n",
    "      rel: 'alternate',\n      title: 'Sitewide Atom feed',\n      [RSS_LINK_ATTR]: 'atom',\n"],
  ["      rel: 'alternate',\n      title: 'Sitewide RSS feed',\n",
    "      rel: 'alternate',\n      title: 'Sitewide RSS feed',\n      [RSS_LINK_ATTR]: 'rss',\n"],
]);

// ---------------------------------------------------------------- settings

patch('src/config/app-config.interface.ts', [
  ['  cms: CmsMetadata;\n',
    `  /** ${MARK}: "Follow" button, upstream's RSS icon (src/app/iplweb-follow) */\n` +
    '  follow?: {\n    enabled: boolean;\n    rssIcon: boolean;\n  };\n' +
    '  cms: CmsMetadata;\n'],
]);

patch('src/config/default-app-config.ts', [
  ['  cms: CmsMetadata = {\n',
    `  // ${MARK}: "Follow" button (e-mail notifications, RSS feed); the RSS icon hidden\n` +
    '  follow: { enabled: boolean; rssIcon: boolean } = {\n    enabled: true,\n    rssIcon: false,\n  };\n\n' +
    '  cms: CmsMetadata = {\n'],
]);

// A section of its own after search: (which ends before the Notify metrics
// comment; quick-search/build.js appends to search: in front of it too).
patch('config/config.example.yml', [
  ['\n\n# Notify metrics\n',
    '\n\n' +
    `# ${MARK}\n` +
    'follow:\n' +
    '  # "Follow" button next to the title of communities and collections: e-mail notifications\n' +
    '  # about new items (DSpace subscriptions, needs mail settings) and the address of the RSS feed.\n' +
    '  enabled: true\n' +
    '  # The RSS icon by search results, recent items and community/collection lists. Hidden by default:\n' +
    '  # the feeds keep working for feed readers and websites (switch the service off with\n' +
    '  # websvc.opensearch.enable), and pages still announce them in their head for feed readers.\n' +
    '  rssIcon: false\n' +
    '\n\n# Notify metrics\n'],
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
  console.log(`${target}: ${Object.keys(add).length} follow strings`);
}
