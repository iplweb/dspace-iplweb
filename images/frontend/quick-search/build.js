// Build-time step of the quick search (docs/quick-search.md; code in overlay
// src/app/iplweb-quick-search), run in the image build after the overlay is
// copied:
//
//   1. patch upstream files (each patch checks the text it expects and fails
//      the build if upstream changed):
//        src/app/search-navbar/themed-search-navbar.component.ts
//            ds-search-navbar (the header magnifier, in every theme) renders
//            the quick search button instead of upstream's sliding input
//        src/config/search-page-config.interface.ts   search.quickSearch
//        src/config/default-app-config.ts             its defaults
//        config/config.example.yml                    its documentation (the
//                                                     configurator reads it)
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
const MARK = 'dspace-iplweb: quick search';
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

// ------------------------------------------------------- header magnifier

// The themed wrapper loads the component by name from a module: both the
// theme's and the base module are ours, so no theme can bring back the
// sliding input.
const TRIGGER = '../iplweb-quick-search/quick-search-trigger.component';
patch('src/app/search-navbar/themed-search-navbar.component.ts', [
  ["    return 'SearchNavbarComponent';\n",
    `    // ${MARK}: the quick search button (src/app/iplweb-quick-search)\n` +
    "    return 'IplwebQuickSearchTriggerComponent';\n"],
  ["    return import(`../../themes/${themeName}/app/search-navbar/search-navbar.component`);\n",
    `    return import('${TRIGGER}');\n`],
  ['    return import(`./search-navbar.component`);\n',
    `    return import('${TRIGGER}');\n`],
]);

// ---------------------------------------------------------------- settings

patch('src/config/search-page-config.interface.ts', [
  ['    filterPlaceholdersCount?: number;\n',
    '    filterPlaceholdersCount?: number;\n' +
    `    /** ${MARK}: the "/" search dialog of the header; off: the magnifier opens the search page */\n` +
    '    quickSearch?: {\n      enabled: boolean;\n      resultsPerGroup: number;\n    };\n'],
]);

patch('src/config/default-app-config.ts', [
  ['    filterPlaceholdersCount: 5,\n',
    '    filterPlaceholdersCount: 5,\n' +
    `    // ${MARK}\n` +
    '    quickSearch: {\n      enabled: true,\n      resultsPerGroup: 10,\n    },\n'],
]);

// Inside the search: section, which ends before the Notify metrics comment.
patch('config/config.example.yml', [
  ['\n\n# Notify metrics\n',
    `\n  # ${MARK}\n` +
    '  quickSearch:\n' +
    '    # Quick search dialog: "/" or the magnifier in the header opens it, results appear while typing\n' +
    '    # (items, authors, communities and collections, subjects). false: the magnifier opens the search page.\n' +
    '    enabled: true\n' +
    '    # Number of results shown in each group of the quick search dialog (1-50).\n' +
    '    resultsPerGroup: 10\n' +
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
  console.log(`${target}: ${Object.keys(add).length} quick search strings`);
}
