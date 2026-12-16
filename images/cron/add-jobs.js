// Build-time helper: append the default DSpace jobs (jobs.json) to Cronicle's
// conf/setup.json, so a fresh Cronicle starts with them already scheduled.
// Usage: node add-jobs.js jobs.json conf/setup.json
'use strict';
const fs = require('fs');
const { CATEGORY, toEvent } = require('./jobs-lib');

const [jobsPath, setupPath] = process.argv.slice(2);
const jobs = JSON.parse(fs.readFileSync(jobsPath, 'utf8'));
const setup = JSON.parse(fs.readFileSync(setupPath, 'utf8'));
const now = Math.floor(Date.now() / 1000);

setup.storage.push(['listPush', 'global/categories', { ...CATEGORY, modified: now, created: now }]);
for (const job of jobs) {
  setup.storage.push(['listPush', 'global/schedule', toEvent(job, now)]);
}

fs.writeFileSync(setupPath, JSON.stringify(setup, null, 2));
console.log(`Added ${jobs.length} DSpace jobs to ${setupPath}`);
