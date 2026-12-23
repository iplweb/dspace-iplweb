// Unit tests of the two-factor login's logic (the server's answer, the data of
// security keys, the QR code).
// Run: cd images/frontend/two-factor && npm ci && npm test
import assert from 'node:assert/strict';
import { it } from 'node:test';

import {
  assertionJson,
  creationOptions,
  credentialJson,
  errorKey,
  grouped,
  parseSecondStep,
  qrPath,
  requestOptions,
} from '../../overlay/src/app/iplweb-two-factor/two-factor.model';

const header = (body: unknown) => Buffer.from(JSON.stringify(body)).toString('base64url');
const buffer = (...bytes: number[]) => new Uint8Array(bytes).buffer;

it('reads the second step from the header', () => {
  const publicKey = { challenge: 'AQID' };
  assert.deepEqual(parseSecondStep(header({ ticket: 't', methods: ['totp', 'key'], publicKey })),
    { ticket: 't', methods: ['totp', 'key'], publicKey, error: null });
  assert.deepEqual(parseSecondStep(header({ error: 'expired' })),
    { ticket: null, methods: [], publicKey: null, error: 'expired' });
});

it('a login without the header, or with an unreadable one, has no second step', (t) => {
  assert.equal(parseSecondStep(null), null);
  assert.equal(parseSecondStep(''), null);
  const warn = t.mock.method(console, 'warn', () => undefined);
  assert.equal(parseSecondStep('%%%'), null);
  assert.equal(warn.mock.callCount(), 1);
});

it('only known reasons have their own text', () => {
  assert.equal(errorKey('locked'), 'iplweb.two-factor.error.locked');
  assert.equal(errorKey('surprise'), 'iplweb.two-factor.error.failed');
  assert.equal(errorKey(null), 'iplweb.two-factor.error.failed');
});

it('turns the options for the browser into bytes', () => {
  const get = requestOptions({ challenge: '-_8', rpId: 'x', allowCredentials: [{ type: 'public-key', id: 'AQI' }] });
  assert.deepEqual([...get.challenge], [251, 255]);
  assert.deepEqual([...get.allowCredentials[0].id], [1, 2]);
  assert.equal(get.rpId, 'x');
  const create = creationOptions({ challenge: 'AQ', user: { id: 'Ag', name: 'n' } });
  assert.deepEqual([...create.user.id], [2]);
  assert.equal(create.user.name, 'n');
  assert.deepEqual(create.excludeCredentials, []);
});

it('turns the key\'s answers into JSON', () => {
  const common = { type: 'public-key', id: 'k', getClientExtensionResults: () => ({}) };
  assert.deepEqual(JSON.parse(assertionJson({ ...common, response: {
    authenticatorData: buffer(1), clientDataJSON: buffer(2), signature: buffer(251, 255), userHandle: buffer(),
  } })), { type: 'public-key', id: 'k', clientExtensionResults: {}, response: {
    authenticatorData: 'AQ', clientDataJSON: 'Ag', signature: '-_8', userHandle: null,
  } });
  assert.deepEqual(JSON.parse(credentialJson({ ...common, response: {
    attestationObject: buffer(1), clientDataJSON: buffer(2), getTransports: () => ['usb'],
  } })).response, { attestationObject: 'AQ', clientDataJSON: 'Ag', transports: ['usb'] });
});

it('draws the QR code and groups the key', () => {
  assert.deepEqual(qrPath(['110', '001']), { size: 10, path: 'M4 4h2v1h-2zM6 5h1v1h-1z' });
  assert.equal(grouped('ABCDEFGHIJ'), 'ABCD EFGH IJ');
});
