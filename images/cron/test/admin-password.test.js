// Tests of Cronicle's admin password handling (../admin-password.sh, sourced
// by ../entrypoint.sh): refusing to start with the default password on a port
// other machines can reach, and applying CRON_ADMIN_PASSWORD at every start.
// storage-cli.js is replaced by a fake that records its arguments.
// Run: node --test images/cron/test/
'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const SCRIPT = path.join(__dirname, '..', 'admin-password.sh');

/** A fake /opt/cronicle: bin/storage-cli.js writes its arguments (JSON) to calls.json. */
function fakeCronicle() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cronicle-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.mkdirSync(path.join(dir, 'logs'));
  fs.writeFileSync(path.join(dir, 'bin', 'storage-cli.js'), `
const fs = require('fs');
if (fs.existsSync('logs/cronicled.pid')) { console.error('ERROR: Please stop Cronicle'); process.exit(1); }
fs.writeFileSync('calls.json', JSON.stringify(process.argv.slice(2)));
`);
  return dir;
}

function run(fn, env, cwd = fakeCronicle()) {
  const r = spawnSync('bash', ['-c', `set -euo pipefail; . "${SCRIPT}"; ${fn}`], {
    cwd,
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  });
  const callsFile = path.join(cwd, 'calls.json');
  const calls = fs.existsSync(callsFile) ? JSON.parse(fs.readFileSync(callsFile, 'utf8')) : null;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls, cwd };
}

test('loopback addresses', () => {
  for (const bind of ['127.0.0.1', '127.0.1.1', '127.255.255.254', '::1', '[::1]', 'localhost']) {
    assert.equal(run(`cron_bind_is_loopback '${bind}'`, {}).status, 0, bind);
  }
  for (const bind of ['', '0.0.0.0', '::', '[::]', '10.0.0.5', '192.168.1.10', '100.77.60.69',
    '127.0.0.1.evil', '1127.0.0.1', '127.0.0', 'localhost.example.org', '::1 ']) {
    assert.equal(run(`cron_bind_is_loopback '${bind}'`, {}).status, 1, JSON.stringify(bind));
  }
});

test('no password: starts when bound to the host only', () => {
  for (const bind of ['127.0.0.1', '::1']) {
    const r = run('cron_check_admin_exposure', { CRON_BIND: bind, CRON_ADMIN_PASSWORD: '' });
    assert.equal(r.status, 0, bind);
  }
});

test('no password: refuses to start on a port other machines reach (or an unknown one)', () => {
  for (const env of [{ CRON_BIND: '0.0.0.0' }, { CRON_BIND: '10.1.2.3', CRON_ADMIN_PASSWORD: '' }, {}]) {
    const r = run('cron_check_admin_exposure', env);
    assert.equal(r.status, 1, JSON.stringify(env));
    assert.match(r.stderr, /CRON_ADMIN_PASSWORD is not set/);
    assert.match(r.stderr, /docs\/cronicle\.md/);
  }
});

test('password set: any address is fine', () => {
  const r = run('cron_check_admin_exposure', { CRON_BIND: '0.0.0.0', CRON_ADMIN_PASSWORD: 'secret' });
  assert.equal(r.status, 0);
});

test('password set: applied at every start, with spaces and * intact, after a stale PID file', () => {
  const dir = fakeCronicle();
  fs.writeFileSync(path.join(dir, 'logs', 'cronicled.pid'), '1'); // left by a killed server
  const password = 'a b * $HOME';
  const r = run('cron_apply_admin_password', { CRON_BIND: '0.0.0.0', CRON_ADMIN_PASSWORD: password }, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, ['admin', 'admin', password]);
  assert.match(r.stdout, /admin password set/);
  // the next start does it again
  fs.rmSync(path.join(dir, 'calls.json'));
  assert.deepEqual(run('cron_apply_admin_password', { CRON_ADMIN_PASSWORD: 'other' }, dir).calls,
    ['admin', 'admin', 'other']);
});

test('no password: the account is left alone, with a warning', () => {
  const r = run('cron_apply_admin_password', { CRON_BIND: '127.0.0.1' });
  assert.equal(r.status, 0);
  assert.equal(r.calls, null);
  assert.match(r.stderr, /CRON_ADMIN_PASSWORD not set/);
});

test('a failing storage-cli stops the start', () => {
  const dir = fakeCronicle();
  fs.writeFileSync(path.join(dir, 'bin', 'storage-cli.js'), 'process.exit(3);');
  assert.notEqual(run('cron_apply_admin_password', { CRON_ADMIN_PASSWORD: 'x' }, dir).status, 0);
});

test('the entrypoint checks before anything else and applies after the setup', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'entrypoint.sh'), 'utf8');
  const check = text.indexOf('\ncron_check_admin_exposure\n');
  const apply = text.indexOf('\ncron_apply_admin_password\n');
  assert.ok(check > 0 && check < text.indexOf('dspace-apply-site'), 'check first');
  assert.ok(apply > text.indexOf('bin/control.sh setup') && apply < text.indexOf('exec node lib/main.js'), 'apply before the server');
  assert.doesNotMatch(text, /control\.sh admin/);
  const compose = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'docker-compose.yml'), 'utf8');
  assert.match(compose, /\n {6}CRON_BIND: \$\{CRON_BIND:-127\.0\.0\.1\}\n/, 'compose passes CRON_BIND, with the port default');
  assert.match(compose, /"\$\{CRON_BIND:-127\.0\.0\.1\}:\$\{CRON_PORT:-3012\}:3012"/);
});
