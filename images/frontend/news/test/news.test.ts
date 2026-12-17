// Unit tests of the news logic (parsing, checks, sanitiser, ordering,
// excerpts, slugs). Run: cd images/frontend/news && npm ci && npm test
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  excerpt,
  formatNewsDate,
  htmlToText,
  isIsoDate,
  isSafeUrl,
  newId,
  NEWS_FIELD,
  NEWS_HIDDEN_FIELD,
  NEWS_LIMITS,
  newsFieldValues,
  NewsItem,
  newsPatch,
  paginate,
  parseSiteNews,
  parseNews,
  parseNewsValue,
  sanitizeNewsHtml,
  serializeNewsItem,
  slugify,
  sortNews,
  storedSize,
  uniqueSlug,
  validateNewsItem,
  visibleNews,
} from '../../overlay/src/app/iplweb-news/news.model';

function item(over: Partial<NewsItem> = {}): NewsItem {
  return {
    id: 'a1', title: 'Title', date: '2026-12-01', html: '<p>Body</p>', lang: '',
    pinned: false, hidden: false, slug: 'title', ...over,
  };
}

describe('parsing', () => {
  it('keeps "unlisted" and unknown keys (dspace-plain writes them)', () => {
    const stored = JSON.stringify({ ...item(), unlisted: true, future: { x: [1] } });
    const parsed = parseNewsValue(stored)!;
    assert.equal(parsed.unlisted, true);
    assert.deepEqual(parsed.extra, { future: { x: [1] } });
    assert.deepEqual(JSON.parse(serializeNewsItem(parsed)), JSON.parse(stored));
    assert.equal(JSON.parse(serializeNewsItem({ ...parsed, unlisted: false })).unlisted, undefined);
    assert.equal(JSON.parse(serializeNewsItem({ ...parsed, extra: { title: 'x' } })).title, 'Title');
    assert.doesNotMatch(serializeNewsItem(item()), /unlisted/);
    assert.deepEqual(visibleNews([item(), item({ id: 'u', slug: 'u', unlisted: true })], 'en').map((i) => i.id), ['a1']);
  });

  it('reads a stored value and writes it back unchanged', () => {
    const value = serializeNewsItem(item({ lang: 'pl', pinned: true }));
    const parsed = parseNewsValue(value);
    assert.deepEqual(parsed, item({ lang: 'pl', pinned: true }));
    assert.equal(serializeNewsItem(parsed!), value);
  });

  it('rejects what is not a news item', () => {
    for (const v of ['', 'plain text', '[]', 'null', '42', '{"id":"a"}',
      JSON.stringify({ ...item(), date: '2026-02-30' }),
      JSON.stringify({ ...item(), date: '1.12.2026' }),
      JSON.stringify({ ...item(), title: '  ' }),
      JSON.stringify({ ...item(), id: 'bad id' }),
      JSON.stringify({ ...item(), lang: 'Polish!' }),
      JSON.stringify({ ...item(), slug: 'Not A Slug' }),
      JSON.stringify({ ...item(), title: 'x'.repeat(NEWS_LIMITS.title + 1) }),
      JSON.stringify({ ...item(), html: 'x'.repeat(NEWS_LIMITS.html + 1) }),
    ]) {
      assert.equal(parseNewsValue(v), null, v.slice(0, 60));
    }
  });

  it('normalises loose values', () => {
    const parsed = parseNewsValue(JSON.stringify({ id: 'x', title: ' Nowa wersja ', date: '2026-01-02', pinned: 'yes' }));
    assert.equal(parsed?.title, 'Nowa wersja');
    assert.equal(parsed?.slug, 'nowa-wersja');
    assert.equal(parsed?.pinned, false);
    assert.equal(parsed?.html, '');
    assert.equal(parsed?.lang, '');
  });

  it('keeps invalid values and duplicates apart', () => {
    const a = serializeNewsItem(item());
    const sameId = serializeNewsItem(item({ slug: 'other' }));
    const sameSlug = serializeNewsItem(item({ id: 'b2' }));
    const ok = serializeNewsItem(item({ id: 'c3', slug: 'third' }));
    const { items, invalid } = parseNews([a, 'garbage', sameId, sameSlug, ok]);
    assert.deepEqual(items.map((i) => i.id), ['a1', 'c3']);
    assert.deepEqual(invalid, ['garbage', sameId, sameSlug]);
  });

  it('counts the stored size', () => {
    const items = [item(), item({ id: 'b', slug: 'b' })];
    assert.equal(storedSize(items, ['xyz']),
      serializeNewsItem(items[0]).length + serializeNewsItem(items[1]).length + 3);
  });
});

describe('hidden items in their own field', () => {
  const shown = serializeNewsItem(item());
  const hidden = serializeNewsItem(item({ id: 'h1', slug: 'secret', hidden: true }));
  const legacy = serializeNewsItem(item({ id: 'old', slug: 'old', hidden: true }));
  const unlisted = serializeNewsItem(item({ id: 'u1', slug: 'about', unlisted: true }));

  it('reads both fields; everything in the hidden one is hidden', () => {
    const asHidden = serializeNewsItem(item({ id: 'h2', slug: 'h2' })); // "hidden": false, but in the hidden field
    const news = parseSiteNews([shown], [hidden, asHidden]);
    assert.deepEqual(news.items.map((i) => [i.id, i.hidden]), [['a1', false], ['h1', true], ['h2', true]]);
    assert.deepEqual(parseSiteNews([shown]).items.map((i) => i.id), ['a1']);
  });

  it('keeps ids and slugs unique over both fields, invalid values with their field', () => {
    const dupe = serializeNewsItem(item({ slug: 'other', hidden: true }));
    const news = parseSiteNews([shown, 'garbage'], [dupe, 'secret garbage', hidden]);
    assert.deepEqual(news.items.map((i) => i.id), ['a1', 'h1']);
    assert.deepEqual(news.invalid, ['garbage']);
    assert.deepEqual(news.invalidHidden, [dupe, 'secret garbage']);
  });

  it('writes hidden items only to the hidden field, unlisted ones stay public', () => {
    const news = parseSiteNews([shown, legacy, unlisted, 'garbage'], [hidden, 'secret garbage']);
    const values = newsFieldValues(news.items, news);
    assert.deepEqual(values.visible, [shown, unlisted, 'garbage']);
    assert.deepEqual(values.hidden, [legacy, hidden, 'secret garbage']);
    for (const value of values.visible) {
      assert.doesNotMatch(value, /"hidden":true/);
    }
  });

  it('moves an item between the fields when it is hidden or shown', () => {
    const news = parseSiteNews([shown], []);
    const hide = newsFieldValues(news.items.map((i) => ({ ...i, hidden: true })), news);
    assert.deepEqual(hide, { visible: [], hidden: [serializeNewsItem(item({ hidden: true }))] });
    const back = parseSiteNews([], hide.hidden);
    const show = newsFieldValues(back.items.map((i) => ({ ...i, hidden: false })), back);
    assert.deepEqual(show, { visible: [shown], hidden: [] });
  });

  it('patches both fields in one request, touching the hidden one only when needed', () => {
    assert.deepEqual(newsPatch({ visible: ['a'], hidden: [] }, { visible: true, hidden: false }), [
      { op: 'remove', path: `/metadata/${NEWS_FIELD}` },
      { op: 'add', path: `/metadata/${NEWS_FIELD}/-`, value: { value: 'a', language: null } },
    ]);
    assert.deepEqual(newsPatch({ visible: [], hidden: ['h'] }, { visible: true, hidden: true }), [
      { op: 'remove', path: `/metadata/${NEWS_FIELD}` },
      { op: 'remove', path: `/metadata/${NEWS_HIDDEN_FIELD}` },
      { op: 'add', path: `/metadata/${NEWS_HIDDEN_FIELD}/-`, value: { value: 'h', language: null } },
    ]);
    assert.deepEqual(newsPatch({ visible: [], hidden: [] }, { visible: false, hidden: false }), []);
    assert.equal(NEWS_HIDDEN_FIELD, 'dspace.cms.news-hidden');
  });

  it('counts the invalid values of both fields in the stored size', () => {
    assert.equal(storedSize([item()], ['ab'], ['cde']), shown.length + 5);
  });
});

describe('validation', () => {
  it('accepts a good item and reports each problem', () => {
    assert.deepEqual(validateNewsItem(item()), []);
    assert.deepEqual(validateNewsItem(item({ title: '' })), ['title-required']);
    assert.deepEqual(validateNewsItem(item({ date: '2026-13-01' })), ['date']);
    assert.deepEqual(validateNewsItem(item({ slug: '-x' })), ['slug']);
    assert.deepEqual(validateNewsItem(item({ lang: 'pl' })), []);
    assert.deepEqual(validateNewsItem(item({ lang: 'zh-Hans' })), []);
    assert.deepEqual(validateNewsItem(item({ html: 'x'.repeat(NEWS_LIMITS.html + 1) })), ['html-too-long']);
  });

  it('finds a slug used by another item', () => {
    const others = [item({ id: 'other', slug: 'title' })];
    assert.deepEqual(validateNewsItem(item(), others), ['slug-taken']);
    assert.deepEqual(validateNewsItem(item(), [item()]), [], 'the item itself does not count');
  });

  it('checks calendar dates', () => {
    assert.ok(isIsoDate('2024-02-29'));
    assert.ok(!isIsoDate('2025-02-29'));
    assert.ok(!isIsoDate('2026-12-1'));
    assert.ok(!isIsoDate(undefined as unknown as string));
  });
});

describe('slugs and ids', () => {
  it('transliterates titles', () => {
    assert.equal(slugify('Nowa wersja – Łódź 2026!'), 'nowa-wersja-lodz-2026');
    assert.equal(slugify('Zażółć gęślą jaźń'), 'zazolc-gesla-jazn');
    assert.equal(slugify('Straße & Ærø'), 'strasse-aero');
    assert.equal(slugify('   '), '');
    assert.ok(slugify('a '.repeat(100)).length <= NEWS_LIMITS.slug);
    assert.ok(!slugify('a '.repeat(100)).endsWith('-'));
  });

  it('makes slugs unique', () => {
    assert.equal(uniqueSlug('Hello', []), 'hello');
    assert.equal(uniqueSlug('Hello', ['hello']), 'hello-2');
    assert.equal(uniqueSlug('Hello', ['hello', 'hello-2']), 'hello-3');
    assert.equal(uniqueSlug('!!!', []), 'news');
    const long = 'x'.repeat(NEWS_LIMITS.slug);
    assert.equal(uniqueSlug(long, [long]).length, NEWS_LIMITS.slug);
  });

  it('makes ids that pass the check', () => {
    const id = newId();
    assert.match(id, /^[a-z0-9]{12}$/);
    assert.deepEqual(validateNewsItem(item({ id })), []);
  });
});

describe('ordering and visibility', () => {
  const items = [
    item({ id: 'old', slug: 'old', date: '2025-01-01', title: 'Old' }),
    item({ id: 'new', slug: 'new', date: '2026-11-30', title: 'New' }),
    item({ id: 'pin', slug: 'pin', date: '2024-05-05', title: 'Pinned', pinned: true }),
    item({ id: 'hid', slug: 'hid', date: '2026-12-31', title: 'Hidden', hidden: true }),
    item({ id: 'en', slug: 'en', date: '2026-12-02', title: 'English only', lang: 'en' }),
    item({ id: 'pl', slug: 'pl', date: '2026-12-03', title: 'Tylko po polsku', lang: 'pl' }),
  ];

  it('puts pinned items first, then the newest', () => {
    assert.deepEqual(sortNews(items).map((i) => i.id), ['pin', 'hid', 'pl', 'en', 'new', 'old']);
  });

  it('shows visitors the items of their language and of all languages, never hidden ones', () => {
    assert.deepEqual(visibleNews(items, 'pl').map((i) => i.id), ['pin', 'pl', 'new', 'old']);
    assert.deepEqual(visibleNews(items, 'en').map((i) => i.id), ['pin', 'en', 'new', 'old']);
    assert.deepEqual(visibleNews(items, 'de').map((i) => i.id), ['pin', 'new', 'old']);
    assert.deepEqual(visibleNews([], 'pl'), []);
  });

  it('does not change its input', () => {
    const copy = items.map((i) => i.id);
    sortNews(items);
    assert.deepEqual(items.map((i) => i.id), copy);
  });

  it('paginates', () => {
    const list = Array.from({ length: 23 }, (_, n) => item({ id: `i${n}`, slug: `s${n}` }));
    assert.deepEqual(paginate(list, 1, 10).items.map((i) => i.id), list.slice(0, 10).map((i) => i.id));
    const last = paginate(list, 3, 10);
    assert.equal(last.items.length, 3);
    assert.equal(last.pages, 3);
    assert.equal(paginate(list, 99, 10).page, 3);
    assert.equal(paginate(list, -1, 10).page, 1);
    assert.equal(paginate(list, NaN, 10).page, 1);
    assert.deepEqual(paginate([], 1, 10), { items: [], page: 1, pages: 1, total: 0 });
  });
});

describe('sanitising HTML', () => {
  const s = sanitizeNewsHtml;

  it('keeps what the editor produces', () => {
    const html = '<h2>Head</h2><p>Text <strong>bold</strong> <em>it</em> <u>u</u> <s>s</s> <code>c</code></p>' +
      '<ul><li>one</li><li>two</li></ul><ol start="3"><li>x</li></ol><blockquote>q</blockquote><hr>' +
      '<p><a href="https://example.org/a?b=1&amp;c=2">link</a> <a href="/items/1">local</a> <a href="#top">top</a> ' +
      '<a href="mailto:a@example.org">mail</a></p><img src="https://example.org/i.png" alt="pic">';
    assert.equal(s(html), html);
  });

  it('drops scripts, styles, frames and forms with their content', () => {
    assert.equal(s('<p>a<script>alert(1)</script>b</p>'), '<p>ab</p>');
    assert.equal(s('<p>a<SCRIPT type="x">alert(1)</SCRIPT >b</p>'), '<p>ab</p>');
    assert.equal(s('<style>p{color:red}</style><p>x</p>'), '<p>x</p>');
    assert.equal(s('<iframe src="https://evil"></iframe>ok'), 'ok');
    assert.equal(s('<svg><script>alert(1)</script></svg>ok'), 'ok');
    assert.equal(s('<script>never closed'), '');
    assert.equal(s('<form action="/x"><input name="a"><button>Go</button></form>'), 'Go');
  });

  it('drops event handlers, style and class attributes', () => {
    assert.equal(s('<p onclick="alert(1)" style="color:red" class="x">t</p>'), '<p>t</p>');
    assert.equal(s('<img src="https://e.org/a.png" onerror="alert(1)">'), '<img src="https://e.org/a.png">');
    assert.equal(s('<a href="/x" onmouseover=alert(1)>t</a>'), '<a href="/x">t</a>');
    assert.equal(s('<p/onclick="alert(1)">t</p>'), '<p>t</p>');
  });

  it('drops unsafe URLs, however they are written', () => {
    for (const href of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java&#x09;script:alert(1)',
      'jav&#97;script:alert(1)', 'javascript&colon;alert(1)', 'vbscript:x', 'data:text/html,<script>alert(1)</script>',
      '//evil.example/x', '/\\evil.example', '&#106;avascript:alert(1)']) {
      assert.equal(s(`<a href="${href.replace(/"/g, '&quot;')}">t</a>`), '<a>t</a>', href);
    }
    assert.equal(s('<img src="javascript:alert(1)">'), '');
    assert.equal(s('<img src="data:image/svg+xml,<svg onload=alert(1)>">'), '');
    assert.ok(!isSafeUrl('mailto:a@b', 'image'));
    assert.ok(isSafeUrl('tel:+48123', 'link'));
    assert.ok(isSafeUrl('?page=2', 'link'));
  });

  it('adds rel to links opening a new window and drops other targets', () => {
    assert.equal(s('<a href="https://e.org" target="_blank">t</a>'), '<a href="https://e.org" target="_blank" rel="noopener noreferrer">t</a>');
    assert.equal(s('<a href="https://e.org" target="_top">t</a>'), '<a href="https://e.org">t</a>');
  });

  it('escapes text and attribute values, removes comments and doctype', () => {
    assert.equal(s('a < b > c & d'), 'a &lt; b &gt; c &amp; d');
    assert.equal(s('<p title="x">t</p>'), '<p>t</p>');
    assert.equal(s('<a title="&quot;><script>alert(1)</script>" href="/">t</a>'),
      '<a title="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;" href="/">t</a>');
    assert.equal(s('<!-- <script>alert(1)</script> -->x<!doctype html>'), 'x');
    assert.equal(s('&lt;script&gt;'), '&lt;script&gt;');
  });

  it('balances tags, renames h1 and unwraps unknown elements', () => {
    assert.equal(s('<p><strong>open'), '<p><strong>open</strong></p>');
    assert.equal(s('<p>a</strong>b</p>'), '<p>ab</p>');
    assert.equal(s('<h1>Big</h1>'), '<h2>Big</h2>');
    assert.equal(s('<custom-el x="1">kept text</custom-el>'), 'kept text');
    assert.equal(s('<ul><li>a<li>b</ul>'), '<ul><li>a<li>b</li></li></ul>');
  });

  it('keeps numeric attributes only when they are numbers', () => {
    assert.equal(s('<img src="/a.png" width="100" height="x">'), '<img src="/a.png" width="100">');
    assert.equal(s('<td colspan="2" rowspan="javascript:1">x</td>'), '<td colspan="2">x</td>');
  });

  it('is fast on hostile input', () => {
    const start = Date.now();
    s('<a title="'.repeat(4000));
    s('<'.repeat(20000));
    s('<p '.repeat(6000));
    assert.ok(Date.now() - start < 2000);
  });
});

describe('text', () => {
  it('turns HTML into plain text', () => {
    // no-break spaces count as whitespace and are collapsed
    assert.equal(htmlToText('<h2>A</h2><p>b&nbsp;c &amp; d</p><ul><li>e</li></ul><script>x()</script>'), 'A b c & d e');
  });

  it('cuts excerpts at a word', () => {
    assert.equal(excerpt('<p>short</p>'), 'short');
    const long = '<p>' + 'word '.repeat(100) + '</p>';
    const e = excerpt(long, 50);
    assert.ok(e.endsWith('…'));
    assert.ok(e.length <= 51);
    assert.ok(!e.includes('wor…'));
  });

  it('formats dates for people', () => {
    assert.equal(formatNewsDate('2026-12-05', 'en'), 'December 5, 2026');
    assert.equal(formatNewsDate('2026-12-05', 'pl'), '5 grudnia 2026');
    assert.equal(formatNewsDate('not a date', 'pl'), 'not a date');
    assert.equal(formatNewsDate('2026-12-05', 'not a language tag!'), '2026-12-05');
  });
});
