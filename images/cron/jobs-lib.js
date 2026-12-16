// Shared by add-jobs.js (build time) and upgrade-jobs.js (container start):
// turns an entry of jobs.json into a Cronicle event, and decides which jobs
// an existing installation still has to get.
'use strict';

const CATEGORY = {
  id: 'dspace',
  title: 'DSpace',
  enabled: 1,
  username: 'admin',
  max_children: 0,
  description: 'DSpace maintenance tasks (dspace-iplweb defaults).',
};

// A jobs.json entry as a Cronicle event (schedule item). Fields of jobs.json
// that are ours, not Cronicle's ("added_in"), are left out.
function toEvent(job, now) {
  const { added_in: _addedIn, ...fields } = job;
  return {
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
    ...fields,
    params: { annotate: 0, json: 0, ...fields.params },
  };
}

// Which jobs to add to an installation whose Cronicle was set up earlier.
// jobs: jobs.json; scheduledIds: ids of the events it has now; offered: ids
// already added once (the state file), or null when there is no state file
// yet (an installation from before upgrade-jobs.js: it had every job without
// "added_in"). A job is added once: an event deleted in the panel afterwards
// stays deleted. Returns { add: [jobs], offered: [ids] } (the new state).
function planUpgrade(jobs, scheduledIds, offered) {
  const known = new Set(offered || jobs.filter((j) => !j.added_in).map((j) => j.id));
  const scheduled = new Set(scheduledIds);
  const add = [];
  for (const job of jobs) {
    if (known.has(job.id)) continue;
    known.add(job.id);
    if (!scheduled.has(job.id)) add.push(job);
  }
  return { add, offered: [...known].sort() };
}

module.exports = { CATEGORY, toEvent, planUpgrade };
