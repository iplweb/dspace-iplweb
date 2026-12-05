// Build-time step of the citation export (docs/citation.md; code in overlay
// src/app/iplweb-citation), run in the image build after the overlay is
// copied:
//
//   1. patch upstream files (each patch checks the text it expects and fails
//      the build if upstream changed):
//        item page templates (simple page of Publication, Dataset and plain
//        items, and the full item page) and their components, in the base
//        app and the "custom" theme: the "Cite" button in the title row, in
//        front of the edit menu (share/build.js puts "Share" inside the edit
//        menu's own template, so the two do not touch the same lines)
//        src/config/app-config.interface.ts       citationExport
//        src/config/default-app-config.ts         its defaults
//        config/config.example.yml                its documentation (the
//                                                 configurator reads it)
//   2. copy the bundled CSL styles and locales (assets/) to
//      src/assets/iplweb-citation/ (served by the UI itself: the dialog
//      fetches nothing from other sites);
//   3. merge i18n/<lang>.json5 into src/assets/i18n/<lang>.json5.
//
// citation-js itself is installed by the Dockerfile (npm install --no-save).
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
const MARK = 'dspace-iplweb: citation';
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

const EDIT_MENU = '<ds-dso-edit-menu></ds-dso-edit-menu>\n';
const BUTTON = 'src/app/iplweb-citation/citation-button.component';

// template, indentation of the edit menu line, the item variable
const TEMPLATES = [
  ['src/app/item-page/simple/item-types/publication/publication.component.html', '  ', 'object'],
  ['src/app/item-page/simple/item-types/untyped-item/untyped-item.component.html', '  ', 'object'],
  ['src/app/item-page/simple/item-types/dataset/dataset.component.html', '  ', 'object'],
  ['src/app/item-page/full/full-item-page.component.html', '                ', 'item'],
];
for (const [rel, indent, item] of TEMPLATES) {
  patch(rel, [
    [indent + EDIT_MENU,
      `${indent}<!-- ${MARK} (src/app/iplweb-citation) -->\n` +
      `${indent}<ds-iplweb-citation-button class="ms-1 align-self-start" [item]="${item}"></ds-iplweb-citation-button>\n` +
      indent + EDIT_MENU],
  ]);
}

// The components that render those templates (the custom theme reuses the
// base templates with its own component classes).
const COMPONENTS = [
  'src/app/item-page/simple/item-types/publication/publication.component.ts',
  'src/app/item-page/simple/item-types/untyped-item/untyped-item.component.ts',
  'src/app/item-page/simple/item-types/dataset/dataset.component.ts',
  'src/app/item-page/full/full-item-page.component.ts',
  'src/themes/custom/app/item-page/simple/item-types/publication/publication.component.ts',
  'src/themes/custom/app/item-page/simple/item-types/untyped-item/untyped-item.component.ts',
  'src/themes/custom/app/item-page/full/full-item-page.component.ts',
];
for (const rel of COMPONENTS) {
  const text = fs.readFileSync(src(rel), 'utf8');
  const imp = /^import \{ DsoEditMenuComponent \} from '[^']+';\n/m.exec(text);
  if (!imp) {
    throw new Error(`${rel}: no import of DsoEditMenuComponent (upstream changed?)`);
  }
  let target = path.relative(path.dirname(src(rel)), src(BUTTON)).split(path.sep).join('/');
  if (!target.startsWith('.')) {
    target = './' + target;
  }
  patch(rel, [
    [imp[0], imp[0] + `// ${MARK}\nimport { CitationButtonComponent } from '${target}';\n`],
    ['    DsoEditMenuComponent,\n', '    CitationButtonComponent,\n    DsoEditMenuComponent,\n'],
  ]);
}

// ---------------------------------------------------------------- settings

patch('src/config/app-config.interface.ts', [
  ['  item: ItemConfig;\n',
    `  /** ${MARK}: "Cite" on item pages (src/app/iplweb-citation) */\n` +
    '  citationExport?: {\n    enabled: boolean;\n    defaultStyle: string;\n    styles: string;\n  };\n' +
    '  item: ItemConfig;\n'],
]);

patch('src/config/default-app-config.ts', [
  ['  // Item Config\n  item: ItemConfig = {\n',
    `  // ${MARK}: "Cite" on item pages; styles: all formats when empty\n` +
    '  citationExport: { enabled: boolean; defaultStyle: string; styles: string } = {\n' +
    "    enabled: true,\n    defaultStyle: 'apa',\n    styles: '',\n  };\n\n" +
    '  // Item Config\n  item: ItemConfig = {\n'],
]);

const KEYS = 'apa, mla, chicago, harvard, ieee, vancouver, iso690, iso690-numeric, bibtex, ris, csl-json';
patch('config/config.example.yml', [
  ['# Item Config\nitem:\n',
    `# ${MARK}\n` +
    'citationExport:\n' +
    '  # "Cite" button next to the title of item pages (publications, datasets, plain items): a dialog\n' +
    '  # with the formatted reference (preview, copy, download) and files for reference managers.\n' +
    '  enabled: true\n' +
    "  # Format selected until the visitor picks another one (the browser remembers the visitor's choice).\n" +
    '  defaultStyle: apa\n' +
    '  # Formats offered, in this order, separated by commas; empty: all of them.\n' +
    `  # Names: ${KEYS}\n` +
    "  styles: ''\n\n" +
    '# Item Config\nitem:\n'],
]);

// ------------------------------------------------------------------ assets

const assets = src('src/assets/iplweb-citation');
fs.rmSync(assets, { recursive: true, force: true });
fs.cpSync(path.join(HERE, 'assets'), assets, { recursive: true });
console.log(`${assets}: ${fs.readdirSync(path.join(assets, 'styles')).length} CSL styles`);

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
  console.log(`${target}: ${Object.keys(add).length} citation strings`);
}
