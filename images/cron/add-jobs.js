// Build-time helper: append the default DSpace jobs (jobs.json) to Cronicle's
// conf/setup.json, so a fresh Cronicle starts with them already scheduled.
// Usage: node add-jobs.js jobs.json conf/setup.json
'use strict';
const fs = require('fs');

const [jobsPath, setupPath] = process.argv.slice(2);
const jobs = JSON.parse(fs.readFileSync(jobsPath, 'utf8'));
const setup = JSON.parse(fs.readFileSync(setupPath, 'utf8'));
const now = Math.floor(Date.now() / 1000);

setup.storage.push(['listPush', 'global/categories', {
  id: 'dspace',
  title: 'DSpace',
  enabled: 1,
  username: 'admin',
  modified: now,
  created: now,
  description: 'DSpace maintenance tasks (dspace-iplweb defaults).',
  max_children: 0,
}]);

for (const job of jobs) {
  setup.storage.push(['listPush', 'global/schedule', {
    category: 'dspace',
    plugin: 'shellplug',
    target: 'maingrp',
    timezone: 'Europe/Warsaw',
    max_children: 1,
    timeout: 6 * 3600,
    catch_up: 0,
    queue_max: 0,
    retries: 0,
    retry_delay: 0,
    detached: 0,
    multiplex: 0,
    notify_success: '',
    notify_fail: '',
    web_hook: '',
    cpu_limit: 0,
    cpu_sustain: 0,
    memory_limit: 0,
    memory_sustain: 0,
    log_max_size: 0,
    username: 'admin',
    modified: now,
    created: now,
    ...job,
    params: { annotate: 0, json: 0, ...job.params },
  }]);
}

fs.writeFileSync(setupPath, JSON.stringify(setup, null, 2));
console.log(`Added ${jobs.length} DSpace jobs to ${setupPath}`);
