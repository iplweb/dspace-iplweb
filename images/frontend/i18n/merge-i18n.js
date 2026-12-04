// Build-time helper: apply <lang>.overrides.json5 on top of the upstream
// src/assets/i18n/<lang>.json5. Usage: node merge-i18n.js <overrides dir> <i18n dir>
'use strict';
const fs = require('fs');
const path = require('path');
const JSON5 = require(require.resolve('json5', { paths: [process.cwd()] }));

const [overridesDir, i18nDir] = process.argv.slice(2);
for (const file of fs.readdirSync(overridesDir)) {
  const m = file.match(/^([\w-]+)\.overrides\.json5$/);
  if (!m) continue;
  const target = path.join(i18nDir, `${m[1]}.json5`);
  const base = JSON5.parse(fs.readFileSync(target, 'utf8'));
  const overrides = JSON5.parse(fs.readFileSync(path.join(overridesDir, file), 'utf8'));
  const unknown = Object.keys(overrides).filter((k) => !(k in base));
  Object.assign(base, overrides);
  fs.writeFileSync(target, JSON.stringify(base, null, 2) + '\n');
  console.log(`${target}: ${Object.keys(overrides).length} overrides` +
    (unknown.length ? `, ${unknown.length} new keys: ${unknown.join(', ')}` : ''));
}
