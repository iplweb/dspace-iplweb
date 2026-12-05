// Unit tests of the quick search logic (settings, queries, requests, result
// groups, highlighting, keyboard, recent searches, the "/" shortcut).
// Run: cd images/frontend/quick-search && npm ci && npm test
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  addRecent,
  buildGroups,
  discoveryQuery,
  fold,
  highlight,
  isSearchable,
  isShortcut,
  itemPath,
  MAX_RECENT,
  moveActive,
  parseRecent,
  QUICK_SEARCH_DEFAULTS,
  quickSearchRequests,
  quickSearchSettings,
  rankFacetValues,
} from '../../overlay/src/app/iplweb-quick-search/quick-search.model';

const md = (o: Record<string, string | string[]>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).map((value) => ({ value }))]));

const searchAnswer = (objects: object[], total = objects.length) => ({
  _embedded: { searchResult: { page: { totalElements: total }, _embedded: { objects: objects.map((o) => ({ _embedded: { indexableObject: o } })) } } },
});
const facetAnswer = (values: [string, number][]) => ({ _embedded: { values: values.map(([label, count]) => ({ label, count })) } });

describe('settings', () => {
  it('defaults when nothing is set', () => {
    assert.deepEqual(quickSearchSettings({}), QUICK_SEARCH_DEFAULTS);
    assert.deepEqual(quickSearchSettings(undefined), QUICK_SEARCH_DEFAULTS);
  });
  it('reads search.quickSearch', () => {
    assert.deepEqual(quickSearchSettings({ search: { quickSearch: { enabled: false, resultsPerGroup: 5 } } }), { enabled: false, resultsPerGroup: 5 });
    assert.equal(quickSearchSettings({ search: { quickSearch: { enabled: 'false' } } }).enabled, false);
    assert.equal(quickSearchSettings({ search: { quickSearch: { resultsPerGroup: '7' } } }).resultsPerGroup, 7);
  });
  it('replaces invalid numbers and caps large ones', () => {
    for (const bad of [0, -1, 2.5, 'x', null]) {
      assert.equal(quickSearchSettings({ search: { quickSearch: { resultsPerGroup: bad } } }).resultsPerGroup, 10, String(bad));
    }
    assert.equal(quickSearchSettings({ search: { quickSearch: { resultsPerGroup: 999 } } }).resultsPerGroup, 50);
  });
});

describe('queries', () => {
  it('folds case and diacritics without changing the length', () => {
    assert.equal(fold('Łódź Żółć'), 'lodz zolc');
    assert.equal(fold('Straße').length, 'Straße'.length);
  });
  it('needs two characters', () => {
    assert.equal(isSearchable('a'), false);
    assert.equal(isSearchable(' a '), false);
    assert.equal(isSearchable('ab'), true);
    assert.equal(isSearchable('()'), false);
  });
  it('makes the last word a prefix and removes Solr syntax', () => {
    assert.equal(discoveryQuery('symplec'), '(symplec OR symplec*)');
    assert.equal(discoveryQuery('Arc  Symplec'), 'arc (symplec OR symplec*)');
    assert.equal(discoveryQuery('title: a('), 'title a');
    assert.equal(discoveryQuery('AND'), '(and OR and*)');
    assert.equal(discoveryQuery('"x" -y'), 'x y');
    assert.equal(discoveryQuery('  '), '');
  });
  it('builds the REST requests', () => {
    const r = quickSearchRequests('http://h/server/', 'Kowal ski', 3);
    assert.deepEqual(r.map((x) => x.id), ['items', 'persons', 'authorNames', 'containers', 'subjects']);
    const items = new URL(r[0].url);
    assert.equal(items.pathname, '/server/api/discover/search/objects');
    assert.equal(items.searchParams.get('query'), 'kowal (ski OR ski*)');
    assert.equal(items.searchParams.get('dsoType'), 'ITEM');
    assert.equal(items.searchParams.get('f.entityType'), 'Person,notequals');
    assert.equal(items.searchParams.get('size'), '3');
    assert.equal(new URL(r[0].fallbackUrl!).searchParams.get('f.entityType'), null);
    assert.equal(new URL(r[1].url).searchParams.get('f.entityType'), 'Person,equals');
    const authors = new URL(r[2].url);
    assert.equal(authors.pathname, '/server/api/discover/facets/author');
    assert.equal(authors.searchParams.get('prefix'), 'Kowal ski');
    assert.deepEqual(new URL(r[3].url).searchParams.getAll('dsoType'), ['COMMUNITY', 'COLLECTION']);
    assert.equal(new URL(r[4].url).pathname, '/server/api/discover/facets/subject');
  });
});

describe('highlighting', () => {
  const marked = (text: string, q: string) => highlight(text, q).map((s) => (s.match ? `[${s.text}]` : s.text)).join('');
  it('marks every word of the query, ignoring case and diacritics', () => {
    assert.equal(marked('Historia Łodzi i łódek', 'lodz'), 'Historia [Łodz]i i łódek');
    assert.equal(marked('Arc algebra is formal', 'ARC form'), '[Arc] algebra is [form]al');
    assert.equal(marked('banana', 'an'), 'b[anan]a');
  });
  it('marks other forms of a word by its stem, not short fragments', () => {
    assert.equal(marked('Journal of Institutional Repositories', 'repository'), 'Journal of Institutional [Repositor]ies');
    assert.equal(marked('Historia ekonomii', 'ekonomia'), 'Historia [ekonomi]i');
    assert.equal(marked('Repo', 'report'), 'Repo');
    assert.equal(marked('Arc', 'xyz'), 'Arc');
  });
  it('keeps the text intact', () => {
    const text = 'Zażółć gęślą jaźń 😀 test';
    assert.equal(highlight(text, 'gesla test').map((s) => s.text).join(''), text);
    assert.equal(marked(text, 'gesla test'), 'Zażółć [gęślą] jaźń 😀 [test]');
    assert.deepEqual(highlight('', 'x'), []);
    assert.equal(marked('a(b)', '('), 'a(b)');
  });
});

describe('result groups', () => {
  const pub = (uuid: string, title: string, extra: Record<string, string | string[]> = {}) =>
    ({ uuid, type: 'item', metadata: md({ 'dc.title': title, 'dspace.entity.type': 'Publication', ...extra }) });
  const person = (uuid: string, family: string, given: string) =>
    ({ uuid, type: 'item', metadata: md({ 'dspace.entity.type': 'Person', 'person.familyName': family, 'person.givenName': given, 'person.jobTitle': 'Researcher' }) });

  it('reads items with authors, year and the entity page', () => {
    const groups = buildGroups({
      items: searchAnswer([
        pub('u1', 'Arc algebra', { 'dc.contributor.author': ['A', 'B', 'C', 'D'], 'dc.date.issued': '2019-04-19' }),
        { uuid: 'u2', type: 'item', metadata: md({ 'dc.title': 'Plain item' }) },
        person('p0', 'Should', 'Not'),
      ]),
    }, 'arc', 10);
    assert.deepEqual(groups.map((g) => g.id), ['items']);
    const [a, b] = groups[0].results;
    assert.equal(groups[0].results.length, 2);
    assert.equal(a.label, 'Arc algebra');
    assert.equal(a.detail.map((x) => x.text).join(''), 'A; B; C … · 2019');
    assert.equal(a.path, '/entities/publication/u1');
    assert.equal(a.badge, '');
    assert.equal(b.path, '/items/u2');
    assert.equal(a.title[0].match, true);
  });

  it('puts Person entities first among authors, then author names not already listed', () => {
    const groups = buildGroups({
      persons: searchAnswer([person('p1', 'Smith', 'Ivan')]),
      authorNames: facetAnswer([['Kipphut-Smith, Shannon', 9], ['Smith, Ivan', 3], ['Smith, Susan', 1]]),
    }, 'smith', 10);
    assert.deepEqual(groups.map((g) => g.id), ['authors']);
    const authors = groups[0].results;
    assert.deepEqual(authors.map((r) => r.label), ['Smith, Ivan', 'Smith, Susan', 'Kipphut-Smith, Shannon']);
    assert.equal(authors[0].path, '/entities/person/p1');
    assert.equal(authors[0].badge, 'iplweb.quick-search.type.person');
    assert.equal(authors[0].detail.map((x) => x.text).join(''), 'Researcher');
    assert.deepEqual(authors[1].queryParams, { 'f.author': 'Smith, Susan,equals' });
    assert.equal(authors[1].count, 1);
    assert.equal(new Set(authors.map((r) => r.id)).size, authors.length);
  });

  it('keeps each group within the size and in a fixed order', () => {
    const many = Array.from({ length: 6 }, (_, i) => [`Subject ${i}`, i] as [string, number]);
    const groups = buildGroups({
      subjects: facetAnswer(many),
      containers: searchAnswer([
        { uuid: 'c1', type: 'community', name: 'Faculty' },
        { uuid: 'c2', type: 'collection', name: 'Theses' },
      ]),
      items: searchAnswer([pub('u1', 'T')]),
    }, 'su', 4);
    assert.deepEqual(groups.map((g) => g.id), ['items', 'containers', 'subjects']);
    assert.equal(groups[2].results.length, 4);
    assert.deepEqual(groups[1].results.map((r) => r.path), ['/communities/c1', '/collections/c2']);
    assert.deepEqual(groups[1].results.map((r) => r.badge), ['iplweb.quick-search.type.community', 'iplweb.quick-search.type.collection']);
  });

  it('ignores failed or malformed answers', () => {
    assert.deepEqual(buildGroups({ items: undefined, persons: { error: 1 }, subjects: { _embedded: { values: [{ label: '' }, {}] } } }, 'x', 5), []);
  });

  it('ranks facet values: whole value, prefix, word prefix, then the rest by count', () => {
    const ranked = rankFacetValues([
      { label: 'Ekonomia rozwoju', count: 1 },
      { label: 'Makroekonomia', count: 50 },
      { label: 'Ekonomia', count: 2 },
      { label: 'Historia ekonomii', count: 9 },
      { label: 'Ekonomiczne', count: 5 },
      { label: 'Teoria, ekonomia', count: 0 },
    ], 'ekonomia');
    assert.deepEqual(ranked.map((v) => v.label),
      ['Ekonomia', 'Ekonomia rozwoju', 'Teoria, ekonomia', 'Makroekonomia', 'Historia ekonomii', 'Ekonomiczne']);
  });

  it('uses custom URLs like the upstream item route', () => {
    assert.equal(itemPath({ uuid: 'u', type: 'item', metadata: md({ 'dspace.entity.type': 'Publication', 'dspace.customurl': 'my-paper' }) }), '/entities/publication/my-paper');
  });
});

describe('keyboard', () => {
  const sizes = [2, 0, 3, 1];
  it('moves through all results with the arrows, wrapping around', () => {
    assert.equal(moveActive(sizes, -1, 'ArrowDown'), 0);
    assert.equal(moveActive(sizes, 1, 'ArrowDown'), 2);
    assert.equal(moveActive(sizes, 5, 'ArrowDown'), 0);
    assert.equal(moveActive(sizes, 0, 'ArrowUp'), 5);
    assert.equal(moveActive(sizes, -1, 'ArrowUp'), 5);
  });
  it('jumps between groups with Tab and Shift+Tab', () => {
    assert.equal(moveActive(sizes, -1, 'Tab'), 0);
    assert.equal(moveActive(sizes, 1, 'Tab'), 2);
    assert.equal(moveActive(sizes, 3, 'Tab'), 5);
    assert.equal(moveActive(sizes, 5, 'Tab'), 0);
    assert.equal(moveActive(sizes, 3, 'Tab', true), 0);
    assert.equal(moveActive(sizes, 0, 'Tab', true), 5);
  });
  it('leaves other keys and empty lists to the browser', () => {
    assert.equal(moveActive(sizes, 0, 'a'), null);
    assert.equal(moveActive(sizes, 0, 'Home'), null);
    assert.equal(moveActive([], -1, 'ArrowDown'), null);
    assert.equal(moveActive([0, 0], -1, 'Tab'), null);
  });
});

describe('recent searches', () => {
  it('adds in front, without duplicates, at most MAX_RECENT', () => {
    let list: string[] = [];
    for (const q of ['one', 'two', 'ONE', 'x', ' three ', 'four', 'five', 'six']) {
      list = addRecent(list, q);
    }
    assert.deepEqual(list, ['six', 'five', 'four', 'three', 'ONE']);
    assert.equal(list.length, MAX_RECENT);
  });
  it('reads only what it wrote', () => {
    assert.deepEqual(parseRecent(null), []);
    assert.deepEqual(parseRecent('not json'), []);
    assert.deepEqual(parseRecent('{"a":1}'), []);
    assert.deepEqual(parseRecent('["ok", 3, "x", "fine"]'), ['ok', 'fine']);
  });
});

describe('the "/" shortcut', () => {
  const key = (over: object = {}) => ({ key: '/', ...over });
  const el = (tagName: string, over: object = {}) => ({ tagName, isContentEditable: false, closest: () => null, ...over });
  it('opens from the page', () => {
    assert.equal(isShortcut(key(), el('BODY')), true);
    assert.equal(isShortcut(key(), el('A')), true);
    assert.equal(isShortcut(key(), null), true);
  });
  it('is typed normally into fields and editors', () => {
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT', 'input']) {
      assert.equal(isShortcut(key(), el(tag)), false, tag);
    }
    assert.equal(isShortcut(key(), el('DIV', { isContentEditable: true })), false);
    assert.equal(isShortcut(key(), el('SPAN', { closest: () => ({}) })), false);
  });
  it('ignores other keys, modifiers and IME composition', () => {
    assert.equal(isShortcut(key({ key: '?' }), el('BODY')), false);
    assert.equal(isShortcut(key({ ctrlKey: true }), el('BODY')), false);
    assert.equal(isShortcut(key({ metaKey: true }), el('BODY')), false);
    assert.equal(isShortcut(key({ isComposing: true }), el('BODY')), false);
    assert.equal(isShortcut(key({ defaultPrevented: true }), el('BODY')), false);
  });
});
