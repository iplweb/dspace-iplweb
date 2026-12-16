// Tests of the default Cronicle jobs (../jobs.json) and of adding new ones to
// an existing installation (../jobs-lib.js, used by ../upgrade-jobs.js).
// Run: node --test images/cron/test/
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { toEvent, planUpgrade } = require('../jobs-lib');

const jobs = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'jobs.json'), 'utf8'));

test('jobs.json: unique ids, a script each, added_in only as a version', () => {
  const ids = jobs.map((j) => j.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const job of jobs) {
    assert.match(job.params.script, /^#!\/bin\/sh\n/, job.id);
    if (job.added_in !== undefined) assert.match(job.added_in, /^\d+\.\d+\.\d+$/, job.id);
  }
});

test('derivative-access runs every 5 minutes, enabled, new in 0.5.1', () => {
  const job = jobs.find((j) => j.id === 'dspace_derivative_access');
  assert.ok(job);
  assert.equal(job.enabled, 1);
  assert.equal(job.added_in, '0.5.1');
  assert.equal(job.timing.minutes.length, 12);
  assert.match(job.params.script, /dsrun pl\.iplweb\.dspace\.mediafilter\.DerivativeAccessSync/);
});

test('toEvent: Cronicle defaults, job fields win, added_in left out', () => {
  const ev = toEvent({ id: 'x', title: 'X', added_in: '1.0.0', timeout: 60, params: { script: 's' } }, 5);
  assert.equal(ev.id, 'x');
  assert.equal(ev.timeout, 60);
  assert.equal(ev.plugin, 'shellplug');
  assert.equal(ev.category, 'dspace');
  assert.equal(ev.created, 5);
  assert.deepEqual(ev.params, { annotate: 0, json: 0, script: 's' });
  assert.ok(!('added_in' in ev));
});

const OLD = { id: 'old', title: 'Old' };
const NEW = { id: 'new', title: 'New', added_in: '0.5.1' };

test('installation from before upgrade-jobs.js gets only the jobs with added_in', () => {
  const plan = planUpgrade([OLD, NEW], ['old'], null);
  assert.deepEqual(plan.add.map((j) => j.id), ['new']);
  assert.deepEqual(plan.offered, ['new', 'old']);
});

test('a job without added_in deleted in the panel is not brought back', () => {
  const plan = planUpgrade([OLD, NEW], [], null);
  assert.deepEqual(plan.add.map((j) => j.id), ['new']);
});

test('a job added once and deleted later stays deleted', () => {
  const plan = planUpgrade([OLD, NEW], ['old'], ['new', 'old']);
  assert.deepEqual(plan.add, []);
  assert.deepEqual(plan.offered, ['new', 'old']);
});

test('a job already scheduled (same id) is only recorded', () => {
  const plan = planUpgrade([OLD, NEW], ['old', 'new'], ['old']);
  assert.deepEqual(plan.add, []);
  assert.deepEqual(plan.offered, ['new', 'old']);
});

test('fresh installation records every job (--record), nothing to add later', () => {
  const plan = planUpgrade(jobs, jobs.map((j) => j.id), jobs.map((j) => j.id));
  assert.deepEqual(plan.add, []);
});
