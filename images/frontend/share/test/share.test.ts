// Unit tests of the share button logic (system share sheet vs copy fallback,
// which address is shared). Run: cd images/frontend/share && npm ci && npm test
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  canShareNatively,
  cleanLocation,
  copyToClipboard,
  mailtoHref,
  persistentUrl,
  ShareNavigator,
  shareNatively,
  shareTarget,
} from '../../overlay/src/app/iplweb-share/share.model';

const DATA = { title: 'Report', url: 'https://repo.example.org/handle/11089/42' };

function domError(name: string): Error {
  const e = new Error(name);
  e.name = name;
  return e;
}

describe('system share sheet or fallback', () => {
  it('uses the sheet when navigator.share exists', () => {
    assert.equal(canShareNatively({ share: async () => undefined }, DATA), true);
  });

  it('falls back without navigator.share (desktop Firefox, Chrome on Linux) or without navigator', () => {
    assert.equal(canShareNatively({}, DATA), false);
    assert.equal(canShareNatively({ clipboard: { writeText: async () => undefined } }, DATA), false);
    assert.equal(canShareNatively(undefined, DATA), false);
  });

  it('respects canShare', () => {
    const seen: unknown[] = [];
    const nav: ShareNavigator = {
      share: async () => undefined,
      canShare: (d) => {
        seen.push(d);
        return false;
      },
    };
    assert.equal(canShareNatively(nav, DATA), false);
    assert.deepEqual(seen, [{ title: 'Report', url: DATA.url }]);
  });

  it('passes the title and the address to the sheet', async () => {
    const calls: unknown[] = [];
    const result = await shareNatively({ share: async (d) => { calls.push(d); } }, DATA);
    assert.equal(result, 'shared');
    assert.deepEqual(calls, [{ title: 'Report', url: DATA.url }]);
  });

  it('closing the sheet is not an error', async () => {
    assert.equal(await shareNatively({ share: async () => { throw domError('AbortError'); } }, DATA), 'cancelled');
  });

  it('a refused sheet asks for the fallback menu', async () => {
    for (const name of ['NotAllowedError', 'InvalidStateError', 'TypeError']) {
      assert.equal(await shareNatively({ share: async () => { throw domError(name); } }, DATA), 'fallback', name);
    }
  });

  it('other errors are not swallowed', async () => {
    await assert.rejects(shareNatively({ share: async () => { throw new RangeError('bug'); } }, DATA), RangeError);
  });
});

describe('copying', () => {
  it('writes the address to the clipboard', async () => {
    const written: string[] = [];
    const nav: ShareNavigator = { clipboard: { writeText: async (t) => { written.push(t); } } };
    assert.equal(await copyToClipboard(nav, DATA.url), true);
    assert.deepEqual(written, [DATA.url]);
  });

  it('keeps the clipboard object as `this`', async () => {
    const clipboard = {
      written: '',
      async writeText(this: { written: string }, t: string) {
        this.written = t;
      },
    };
    assert.equal(await copyToClipboard({ clipboard }, 'x'), true);
    assert.equal(clipboard.written, 'x');
  });

  it('reports false without the Clipboard API (plain http, old browsers)', async () => {
    assert.equal(await copyToClipboard({}, DATA.url), false);
    assert.equal(await copyToClipboard({ clipboard: {} }, DATA.url), false);
    assert.equal(await copyToClipboard(undefined, DATA.url), false);
  });

  it('reports false when the browser refuses', async () => {
    for (const name of ['NotAllowedError', 'SecurityError']) {
      const nav: ShareNavigator = { clipboard: { writeText: async () => { throw domError(name); } } };
      assert.equal(await copyToClipboard(nav, DATA.url), false, name);
    }
  });

  it('other errors are not swallowed', async () => {
    const nav: ShareNavigator = { clipboard: { writeText: async () => { throw new RangeError('bug'); } } };
    await assert.rejects(copyToClipboard(nav, DATA.url), RangeError);
  });
});

describe('e-mail', () => {
  it('puts the title in the subject and the address in the body', () => {
    const href = mailtoHref({ title: 'Raport & wnioski', url: 'https://r.example/items/1?a=b' });
    assert.ok(href.startsWith('mailto:?subject='));
    const params = new URLSearchParams(href.slice('mailto:?'.length));
    assert.equal(params.get('subject'), 'Raport & wnioski');
    assert.equal(params.get('body'), 'Raport & wnioski\nhttps://r.example/items/1?a=b');
  });

  it('without a title only the address', () => {
    const params = new URLSearchParams(mailtoHref({ title: '', url: 'https://r.example/' }).slice('mailto:?'.length));
    assert.equal(params.get('body'), 'https://r.example/');
  });
});

describe('which address', () => {
  const SITE = 'https://repo.example.org/items/abc';

  it('prefers the handle address of the object', () => {
    assert.equal(
      persistentUrl(['https://hdl.handle.net/11089/42'], '11089/42', SITE),
      'https://hdl.handle.net/11089/42');
    assert.equal(
      persistentUrl(['http://hdl.handle.net/11089/42'], '11089/42', SITE),
      'https://hdl.handle.net/11089/42', 'hdl.handle.net over https');
    assert.equal(
      persistentUrl(['https://repo.example.org/handle/123456789/5'], '123456789/5', SITE),
      'https://repo.example.org/handle/123456789/5', 'local handle address with the default prefix');
    assert.equal(
      persistentUrl(['http://repo.example.org/handle/11089/42'], '11089/42', SITE),
      'https://repo.example.org/handle/11089/42', 'own host, protocol of the site');
  });

  it('picks the value with the own handle among other identifiers', () => {
    assert.equal(
      persistentUrl(['https://doi.org/10.1/x', 'not a url', 'urn:nbn:pl:1', 'https://repo.example.org/handle/11089/4',
        'https://repo.example.org/handle/11089/42/'], '11089/42', SITE),
      'https://repo.example.org/handle/11089/42/');
  });

  it('skips hdl.handle.net with the unregistered prefix 123456789', () => {
    assert.equal(persistentUrl(['http://hdl.handle.net/123456789/5'], '123456789/5', SITE), undefined);
  });

  it('skips addresses of another installation (imported items)', () => {
    assert.equal(persistentUrl(['https://demo.example.com/handle/11089/42'], '11089/42', SITE), undefined);
    assert.equal(persistentUrl(['https://repo.example.org:8443/handle/11089/42'], '11089/42', SITE), undefined);
  });

  it('nothing without a handle or a matching value', () => {
    assert.equal(persistentUrl(['https://hdl.handle.net/11089/42'], undefined, SITE), undefined);
    assert.equal(persistentUrl(['https://hdl.handle.net/11089/42'], '', SITE), undefined);
    assert.equal(persistentUrl([], '11089/42', SITE), undefined);
    assert.equal(persistentUrl(['ftp://repo.example.org/11089/42', 'javascript:alert(1)//11089/42'], '11089/42', SITE),
      undefined);
  });

  it('the page address loses its query and fragment', () => {
    assert.equal(cleanLocation('https://r.example/items/abc?query=secret&page=2#files'), 'https://r.example/items/abc');
  });

  it('shareTarget: persistent address, else the page', () => {
    const page = 'https://r.example/entities/publication/abc?scope=x';
    assert.deepEqual(
      shareTarget(' Title ', page, { uris: ['https://hdl.handle.net/11089/42'], handle: '11089/42' }),
      { title: 'Title', url: 'https://hdl.handle.net/11089/42' });
    assert.deepEqual(
      shareTarget('Title', page, { uris: ['https://r.example/handle/11089/42'], handle: '11089/42' }),
      { title: 'Title', url: 'https://r.example/handle/11089/42' });
    assert.deepEqual(
      shareTarget('Title', page, { uris: ['http://hdl.handle.net/123456789/5'], handle: '123456789/5' }),
      { title: 'Title', url: 'https://r.example/entities/publication/abc' });
    assert.deepEqual(shareTarget('News', 'https://r.example/news/new-version'),
      { title: 'News', url: 'https://r.example/news/new-version' });
  });
});
