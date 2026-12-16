// Container start, before Cronicle runs: add to an existing installation the
// DSpace jobs of jobs.json it does not have yet (Cronicle reads conf/setup.json
// only on its very first start). Each job is added once; the ids added are
// kept in data/.dspace-iplweb-jobs.json, so a job deleted in the panel is not
// brought back. Jobs without "added_in" in jobs.json count as known on an
// installation from before this script (it was set up with them).
// Usage (from /opt/cronicle): node upgrade-jobs.js conf/dspace-jobs.json
//        node upgrade-jobs.js --record conf/dspace-jobs.json   (after setup:
//        all jobs are there, only write the state file)
'use strict';
const fs = require('fs');
const path = require('path');
const { toEvent, planUpgrade } = require('./jobs-lib');

const STATE = 'data/.dspace-iplweb-jobs.json';

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null; // installation from before this script
    throw err;
  }
}

function writeState(offered) {
  fs.writeFileSync(STATE, JSON.stringify(offered, null, 2) + '\n');
}

function main() {
  const args = process.argv.slice(2);
  const record = args[0] === '--record';
  const jobsPath = path.resolve(record ? args[1] : args[0]);
  const jobs = JSON.parse(fs.readFileSync(jobsPath, 'utf8'));
  process.chdir('/opt/cronicle');
  if (record) {
    writeState(jobs.map((j) => j.id).sort());
    return;
  }

  const config = require('/opt/cronicle/conf/config.json');
  config.Storage.transactions = false;
  config.Storage.log_event_types = {};
  const StandaloneStorage = require('/opt/cronicle/node_modules/pixl-server-storage/standalone');
  const storage = new StandaloneStorage(config.Storage, (err) => {
    if (err) throw err;
    storage.listGet('global/schedule', 0, 0, (err2, events) => {
      if (err2) throw err2;
      const plan = planUpgrade(jobs, (events || []).map((e) => e.id), readState());
      const now = Math.floor(Date.now() / 1000);
      const push = (i) => {
        if (i >= plan.add.length) {
          writeState(plan.offered);
          storage.shutdown(() => process.exit(0));
          return;
        }
        const job = plan.add[i];
        storage.listPush('global/schedule', toEvent(job, now), (err3) => {
          if (err3) throw err3;
          console.log(`Cronicle: added the DSpace task "${job.title}" (${job.id}, new in ${job.added_in || '?'})`);
          push(i + 1);
        });
      };
      push(0);
    });
  });
}

main();
