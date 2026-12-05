// Unit tests of the follow button logic (settings, feed addresses, head
// links, e-mail menu state, return path after login, copying).
// Run: cd images/frontend/follow && npm ci && npm test
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  copyToClipboard,
  emailState,
  FEED_LINK_ATTR,
  feedLinks,
  feedUrl,
  FOLLOW_DEFAULTS,
  followSettings,
  MENU_PLACEMENT,
  returnPath,
  serviceEnabled,
} from '../../overlay/src/app/iplweb-follow/follow.model';

const UUID = '282164f5-d325-4740-8dd1-fa4d6d3e7200';

describe('settings', () => {
  it('defaults: button on, RSS icon hidden', () => {
    assert.deepEqual(followSettings(undefined), { enabled: true, rssIcon: false });
    assert.deepEqual(followSettings({}), FOLLOW_DEFAULTS);
    assert.deepEqual(followSettings({ follow: null }), FOLLOW_DEFAULTS);
  });
  it('reads follow.enabled and follow.rssIcon', () => {
    assert.deepEqual(followSettings({ follow: { enabled: false, rssIcon: true } }), { enabled: false, rssIcon: true });
  });
  it('accepts strings from environment variables', () => {
    assert.deepEqual(followSettings({ follow: { enabled: 'false', rssIcon: ' TRUE ' } }), { enabled: false, rssIcon: true });
  });
  it('ignores values that are not booleans', () => {
    assert.deepEqual(followSettings({ follow: { enabled: 'yes please', rssIcon: 1 } }), FOLLOW_DEFAULTS);
  });
});

describe('OpenSearch service', () => {
  it('on only for "true"', () => {
    assert.equal(serviceEnabled(['true']), true);
    assert.equal(serviceEnabled([' True']), true);
    assert.equal(serviceEnabled(['false']), false);
    assert.equal(serviceEnabled([]), false);
    assert.equal(serviceEnabled(undefined), false);
  });
});

describe('feed address', () => {
  it('scoped, newest items first', () => {
    assert.equal(feedUrl('https://repo.example/server', 'opensearch/search', UUID),
      `https://repo.example/server/opensearch/search?format=rss&scope=${UUID}&sort=dc.date.accessioned&sort_direction=DESC&query=*`);
  });
  it('atom', () => {
    assert.match(feedUrl('https://repo.example/server', 'opensearch/search', UUID, 'atom')!, /\?format=atom&scope=/);
  });
  it('tolerates slashes around the parts', () => {
    assert.equal(feedUrl('https://repo.example/server/', '/opensearch/search/', undefined),
      'https://repo.example/server/opensearch/search?format=rss&sort=dc.date.accessioned&sort_direction=DESC&query=*');
  });
  it('encodes the scope', () => {
    assert.match(feedUrl('https://r/server', 'opensearch/search', 'a b&c')!, /scope=a%20b%26c&/);
  });
  it('nothing without the REST address or the service path', () => {
    assert.equal(feedUrl(undefined, 'opensearch/search', UUID), undefined);
    assert.equal(feedUrl('https://r/server', '', UUID), undefined);
    assert.equal(feedUrl('https://r/server', undefined, UUID), undefined);
  });
});

describe('head links', () => {
  it('RSS and Atom, titled with the name, marked as ours', () => {
    const links = feedLinks('Articles', 'https://r/rss', 'https://r/atom');
    assert.deepEqual(links.map((l) => [l.rel, l.type, l.title, l.href]), [
      ['alternate', 'application/rss+xml', 'Articles (RSS)', 'https://r/rss'],
      ['alternate', 'application/atom+xml', 'Articles (Atom)', 'https://r/atom'],
    ]);
    assert.ok(links.every((l) => FEED_LINK_ATTR in l));
  });
  it('without a name', () => {
    assert.equal(feedLinks('  ', 'https://r/rss', undefined)[0].title, 'RSS');
  });
  it('none when the service is off', () => {
    assert.deepEqual(feedLinks('Articles', undefined, undefined), []);
  });
});

describe('e-mail state', () => {
  it('unknown login: loading', () => assert.equal(emailState(undefined), 'loading'));
  it('not logged in: login hint', () => assert.equal(emailState(false), 'anonymous'));
  it('logged in, permission not known yet', () => assert.equal(emailState(true), 'loading'));
  it('logged in, subscriptions not known yet', () => assert.equal(emailState(true, true), 'loading'));
  it('logged in, not allowed', () => assert.equal(emailState(true, false), 'unavailable'));
  it('logged in, not subscribed', () => assert.equal(emailState(true, true, false), 'subscribe'));
  it('logged in, subscribed', () => assert.equal(emailState(true, true, true), 'manage'));
});

describe('return path after login', () => {
  it('the current page with its query, without the fragment', () => {
    assert.equal(returnPath('/collections/x?cp.page=2#top'), '/collections/x?cp.page=2');
  });
  it('never another site', () => {
    assert.equal(returnPath('//evil.example/x'), '/');
    assert.equal(returnPath('https://evil.example/x'), '/');
    assert.equal(returnPath(''), '/');
    assert.equal(returnPath(undefined), '/');
  });
});

describe('copying', () => {
  const named = (name: string) => Object.assign(new Error(name), { name });

  it('copies with the Clipboard API', async () => {
    let written = '';
    const nav = { clipboard: { writeText: async (t: string) => { written = t; } } };
    assert.equal(await copyToClipboard(nav, 'https://r/rss'), true);
    assert.equal(written, 'https://r/rss');
  });
  it('keeps the clipboard as "this"', async () => {
    const clipboard = {
      text: '',
      async writeText(this: { text: string }, t: string) { this.text = t; },
    };
    assert.equal(await copyToClipboard({ clipboard }, 'x'), true);
    assert.equal(clipboard.text, 'x');
  });
  it('no Clipboard API (plain http, old browsers): copy by hand', async () => {
    assert.equal(await copyToClipboard(undefined, 'x'), false);
    assert.equal(await copyToClipboard({}, 'x'), false);
    assert.equal(await copyToClipboard({ clipboard: {} }, 'x'), false);
  });
  for (const name of ['NotAllowedError', 'SecurityError', 'InvalidStateError']) {
    it(`refused (${name}): copy by hand`, async () => {
      const nav = { clipboard: { writeText: async () => { throw named(name); } } };
      assert.equal(await copyToClipboard(nav, 'x'), false);
    });
  }
  it('other errors are bugs: re-thrown', async () => {
    const nav = { clipboard: { writeText: async () => { throw new TypeError('boom'); } } };
    await assert.rejects(copyToClipboard(nav, 'x'), TypeError);
  });
});

describe('menu placement', () => {
  it('below first, then above: flips where there is no room', () => {
    assert.deepEqual([...MENU_PLACEMENT], ['bottom-end', 'bottom-start', 'top-end', 'top-start']);
  });
});
