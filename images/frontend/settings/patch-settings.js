// UI settings dspace-angular 10.1 does not have, added at image build time
// (each patch checks the text it expects and fails the build if upstream
// changed):
//
//   search.pageSize   results per page of the search pages before the
//                     visitor picks another size (upstream: fixed 10);
//                     DSPACE_SEARCH_PAGESIZE or config.yml. Use one of the
//                     sizes of the page size menu (5, 10, 20, 40, 60, 80, 100).
//
// Usage: node patch-settings.js <dspace-angular source dir>
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
if (!root) {
  console.error('usage: node patch-settings.js <source dir>');
  process.exit(2);
}
const MARK = 'dspace-iplweb: settings';

function patch(rel, edits) {
  const file = path.join(root, rel);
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

patch('src/config/search-page-config.interface.ts', [
  ['    filterPlaceholdersCount?: number;\n',
    '    filterPlaceholdersCount?: number;\n' +
    `    /** ${MARK}: results per page of the search pages (one of the page size menu's sizes) */\n` +
    '    pageSize?: number;\n'],
]);

patch('src/config/default-app-config.ts', [
  ['    filterPlaceholdersCount: 5,\n  };\n',
    `    filterPlaceholdersCount: 5,\n    // ${MARK}: results per page of the search pages\n    pageSize: 10,\n  };\n`],
]);

patch('src/app/shared/search/search-configuration.service.ts', [
  ['    id: this.paginationID,\n    pageSize: 10,\n',
    `    id: this.paginationID,\n    // ${MARK}: search.pageSize\n    pageSize: this.appConfig?.search?.pageSize || 10,\n`],
]);

patch('config/config.example.yml', [
  ['  defaultFiltersCount: 5\n',
    '  defaultFiltersCount: 5\n' +
    `  # ${MARK}\n` +
    '  # Number of results per page on the search pages, before the visitor picks another size.\n' +
    '  # Use one of the sizes of the page size menu: 5, 10, 20, 40, 60, 80, 100.\n' +
    '  pageSize: 10\n'],
]);
