// Build-time helper: extract upstream defaults that apply-site.js needs at
// runtime (the list of UI languages with their labels, the CMS metadata list)
// from src/config/default-app-config.ts. Fails the build if they are not found.
// Usage: node extract-defaults.js <default-app-config.ts> > defaults.json
'use strict';
const fs = require('fs');

const src = fs.readFileSync(process.argv[2], 'utf8');
const languages = [...src.matchAll(/\{\s*code:\s*'([^']+)',\s*label:\s*'([^']+)',\s*active:\s*(true|false)\s*\}/g)]
  .map((m) => ({ code: m[1], label: m[2] }));
const cms = src.match(/cms:\s*CmsMetadata\s*=\s*\{\s*metadataList:\s*\[([^\]]*)\]/);
if (languages.length < 2 || !languages.some((l) => l.code === 'pl') || !cms) {
  console.error('extract-defaults.js: languages or cms.metadataList not found in ' + process.argv[2]);
  process.exit(1);
}
const cmsMetadataList = [...cms[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
process.stdout.write(JSON.stringify({ languages, cmsMetadataList }, null, 2) + '\n');
