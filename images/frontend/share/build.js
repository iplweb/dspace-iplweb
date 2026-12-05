// Build-time step of the share button (docs/share.md; code in overlay
// src/app/iplweb-share), run in the image build after the overlay is copied:
//
//   1. patch upstream files (each patch checks the text it expects and fails
//      the build if upstream changed):
//        src/app/shared/dso-page/dso-edit-menu/dso-edit-menu.component.html
//        src/app/shared/dso-page/dso-edit-menu/dso-edit-menu.component.ts
//            the button in front of the edit menu: item pages (every entity
//            type, simple and full), collection and community pages
//        src/config/app-config.interface.ts       shareButton.enabled
//        src/config/default-app-config.ts         its default (true)
//        config/config.example.yml                its documentation, and a
//                                                 warning on addToAnyPlugin (the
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
const MARK = 'dspace-iplweb: share';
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

// ------------------------------------------------------------ the button

// The edit menu sits next to the title of every item type (simple and full
// page), of collections and of communities; for visitors it is empty. The
// button goes in front of it, in a flex row of its own, so the menu's
// role="menubar" does not include it.
{
  const rel = 'src/app/shared/dso-page/dso-edit-menu/dso-edit-menu.component.html';
  const file = src(rel);
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes(MARK)) {
    console.log(`${rel}: already patched`);
  } else {
    if (!text.startsWith('<div class="dso-edit-menu d-flex"') || !text.endsWith('</div>\n')) {
      throw new Error(`${rel}: unexpected template (upstream changed?)`);
    }
    fs.writeFileSync(file,
      `<!-- ${MARK} (src/app/iplweb-share) -->\n` +
      '<div class="iplweb-dso-actions d-flex align-items-start">\n' +
      '<ds-iplweb-share-button class="ms-1"></ds-iplweb-share-button>\n' +
      text +
      '</div>\n');
    console.log(`${rel}: patched`);
  }
}

patch('src/app/shared/dso-page/dso-edit-menu/dso-edit-menu.component.ts', [
  ["import { ThemeService } from '../../theme-support/theme.service';\n",
    "import { ThemeService } from '../../theme-support/theme.service';\n" +
    `// ${MARK}\nimport { ShareButtonComponent } from '../../../iplweb-share/share-button.component';\n`],
  ['    NgComponentOutlet,\n  ],\n',
    '    NgComponentOutlet,\n    ShareButtonComponent,\n  ],\n'],
]);

// ----------------------------------------------------------------- setting

patch('src/config/app-config.interface.ts', [
  ['  addToAnyPlugin: AddToAnyPluginConfig;\n',
    '  addToAnyPlugin: AddToAnyPluginConfig;\n' +
    `  /** ${MARK}: the self-hosted share button (src/app/iplweb-share) */\n` +
    '  shareButton?: {\n    enabled: boolean;\n  };\n'],
]);

patch('src/config/default-app-config.ts', [
  ["    title: 'DSpace demo',\n  };\n",
    "    title: 'DSpace demo',\n  };\n\n" +
    `  // ${MARK}: the self-hosted share button (system share sheet or copy link)\n` +
    '  shareButton: { enabled: boolean } = {\n    enabled: true,\n  };\n'],
]);

patch('config/config.example.yml', [
  ['# Configuration of social links using AddToAny plugin\naddToAnyPlugin:\n  # This is enabled flag\n',
    `# ${MARK}\n` +
    'shareButton:\n' +
    '  # "Share" button next to the title of items, collections, communities and news items.\n' +
    '  # Opens the system share sheet where the browser has one (phones, Safari, Chrome/Edge on Windows),\n' +
    '  # otherwise a small menu: copy link, send by e-mail. Self-hosted: no third-party script, no tracking.\n' +
    '  enabled: true\n\n' +
    '# Configuration of social links using AddToAny plugin\naddToAnyPlugin:\n' +
    '  # WARNING (dspace-iplweb): loads a third-party script (static.addtoany.com) into every page,\n' +
    "  # which sends visitors' data to AddToAny. Enabling it needs a mention in the privacy policy\n" +
    '  # and cookie consent. The self-hosted share button (shareButton.enabled) is the recommended\n' +
    '  # alternative.\n' +
    '  # This is enabled flag\n'],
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
  console.log(`${target}: ${Object.keys(add).length} share strings`);
}
