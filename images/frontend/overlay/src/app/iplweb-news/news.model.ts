// dspace-iplweb news ("Aktualności", docs/news.md): the data model and the
// logic that does not need Angular (parsing, checks, HTML sanitising,
// ordering, excerpts, slugs), so it runs the same in the browser, in the SSR
// server and in the unit tests (images/frontend/news/test).
//
// Storage: the repeatable Site metadata fields "dspace.cms.news" (items
// visitors may see) and "dspace.cms.news-hidden" (hidden items), one value per
// news item, each value a JSON object (NewsItem), stored without a metadata
// language (the item's own "lang" says which UI language shows it). The
// backend hides the second field from everyone but site administrators
// (metadata.hide.dspace.cms.news-hidden), so a hidden item is not in the
// REST answers visitors get. The Site object is sent with every page, hence
// the size limits below.

export const NEWS_FIELD = 'dspace.cms.news';
/** Hidden items: readable only by site administrators (docs/news.md#storage). */
export const NEWS_HIDDEN_FIELD = 'dspace.cms.news-hidden';

/** Limits checked by the editor (and on reading, so a hand-made value cannot blow up the pages). */
export const NEWS_LIMITS = {
  title: 200,
  slug: 80,
  /** HTML of one item, characters */
  html: 20000,
  /** number of items */
  items: 100,
  /** all values together (JSON), characters: the Site object is sent with every page */
  total: 200000,
  /** excerpt on the home page and the archive, characters */
  excerpt: 220,
};

export interface NewsItem {
  /** stable identifier (random, [A-Za-z0-9_-]) */
  id: string;
  title: string;
  /** publication date, ISO yyyy-mm-dd */
  date: string;
  /** body, HTML (sanitised again on every render) */
  html: string;
  /** UI language code that shows the item; '' = every language */
  lang: string;
  /** shown before the others */
  pinned: boolean;
  /** kept, but not shown to visitors */
  hidden: boolean;
  /** address part: /news/<slug> */
  slug: string;
  /**
   * reachable at its address, but left out of the home page block and the
   * archive (an info page linked from the menu or the footer); stored only when true
   */
  unlisted?: boolean;
  /** keys of the stored value this model does not know, written back unchanged */
  extra?: Record<string, unknown>;
}

/** The keys of a stored item this model reads; any other key is kept in extra. */
const KNOWN_KEYS = new Set(['id', 'title', 'date', 'html', 'lang', 'pinned', 'hidden', 'unlisted', 'slug']);

export interface ParsedNews {
  items: NewsItem[];
  /** values that are not valid news items (kept untouched when saving) */
  invalid: string[];
  /** the same, of the hidden field: written back there, never to the public one */
  invalidHidden?: string[];
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether a string is a real calendar date written yyyy-mm-dd. */
export function isIsoDate(date: string): boolean {
  const m = DATE_RE.exec(date ?? '');
  if (!m) {
    return false;
  }
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** Lower-case ASCII address part from a title ("Nowa wersja – Łódź 2026" → "nowa-wersja-lodz-2026"). */
export function slugify(text: string): string {
  const slug = (text ?? '')
    .replace(/[łŁ]/g, 'l')
    .replace(/[ßẞ]/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[øØ]/g, 'o')
    .replace(/[đĐ]/g, 'd')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, NEWS_LIMITS.slug)
    .replace(/-+$/, '');
  return slug;
}

/** A slug not used by another item: "abc", "abc-2", "abc-3", ... */
export function uniqueSlug(wanted: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = slugify(wanted) || 'news';
  if (!used.has(base)) {
    return base;
  }
  for (let i = 2; ; i++) {
    const suffix = `-${i}`;
    const candidate = base.slice(0, NEWS_LIMITS.slug - suffix.length).replace(/-+$/, '') + suffix;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
}

/** A new random id. */
export function newId(random: () => number = Math.random): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 12; i++) {
    id += chars[Math.floor(random() * chars.length)];
  }
  return id;
}

/** Problems of an item (translation keys of the editor, iplweb.news.error.*); empty = fine. */
export function validateNewsItem(item: NewsItem, others: NewsItem[] = []): string[] {
  const errors: string[] = [];
  if (!ID_RE.test(item.id ?? '')) {
    errors.push('id');
  }
  const title = (item.title ?? '').trim();
  if (!title) {
    errors.push('title-required');
  } else if (title.length > NEWS_LIMITS.title) {
    errors.push('title-too-long');
  }
  if (!isIsoDate(item.date)) {
    errors.push('date');
  }
  if ((item.html ?? '').length > NEWS_LIMITS.html) {
    errors.push('html-too-long');
  }
  if (item.lang !== '' && !LANG_RE.test(item.lang ?? '')) {
    errors.push('lang');
  }
  if (!SLUG_RE.test(item.slug ?? '') || item.slug.length > NEWS_LIMITS.slug) {
    errors.push('slug');
  } else if (others.some((o) => o.id !== item.id && o.slug === item.slug)) {
    errors.push('slug-taken');
  }
  return errors;
}

/**
 * One stored value as a news item, or null when it is not one. Fields are
 * normalised (trimmed title, booleans); an item breaking a limit is rejected.
 */
export function parseNewsValue(value: string): NewsItem | null {
  if (typeof value !== 'string' || value.length > NEWS_LIMITS.html + 2000) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch (e) {
    if (e instanceof SyntaxError) {
      return null; // not JSON: kept as an invalid value
    }
    throw e;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const o = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const item: NewsItem = {
    id: str(o.id),
    title: str(o.title).trim(),
    date: str(o.date),
    html: str(o.html),
    lang: str(o.lang),
    pinned: o.pinned === true,
    hidden: o.hidden === true,
    slug: str(o.slug),
  };
  if (o.unlisted === true) {
    item.unlisted = true;
  }
  const extra = Object.fromEntries(Object.entries(o).filter(([key]) => !KNOWN_KEYS.has(key)));
  if (Object.keys(extra).length) {
    item.extra = extra;
  }
  if (!item.slug && item.title) {
    item.slug = slugify(item.title) || item.id.toLowerCase();
  }
  return validateNewsItem(item).length ? null : item;
}

/** All stored values: the valid items (unique ids and slugs, first one wins) and the rest. */
export function parseNews(values: string[]): ParsedNews {
  const items: NewsItem[] = [];
  const invalid: string[] = [];
  const ids = new Set<string>();
  const slugs = new Set<string>();
  for (const value of values ?? []) {
    const item = parseNewsValue(value);
    if (!item || ids.has(item.id) || slugs.has(item.slug)) {
      invalid.push(value);
      continue;
    }
    ids.add(item.id);
    slugs.add(item.slug);
    items.push(item);
  }
  return { items, invalid };
}

/**
 * The items of both fields: values of the public field first (an item there
 * marked "hidden" is hidden too: stored by a version before the hidden field),
 * then those of the hidden field, all of which are hidden. Ids and slugs are
 * unique over both; invalid values are kept apart per field.
 */
export function parseSiteNews(publicValues: string[], hiddenValues: string[] = []): ParsedNews {
  const items: NewsItem[] = [];
  const invalid: string[] = [];
  const invalidHidden: string[] = [];
  const ids = new Set<string>();
  const slugs = new Set<string>();
  const tagged = [
    ...(publicValues ?? []).map((value) => ({ value, hidden: false })),
    ...(hiddenValues ?? []).map((value) => ({ value, hidden: true })),
  ];
  for (const { value, hidden } of tagged) {
    const item = parseNewsValue(value);
    if (!item || ids.has(item.id) || slugs.has(item.slug)) {
      (hidden ? invalidHidden : invalid).push(value);
      continue;
    }
    ids.add(item.id);
    slugs.add(item.slug);
    items.push(hidden ? { ...item, hidden: true } : item);
  }
  return { items, invalid, invalidHidden };
}

/**
 * What to store in each field: items visitors may see (and the invalid values
 * of that field) in the public one, hidden items (and the hidden field's
 * invalid values) in the hidden one.
 */
export function newsFieldValues(items: NewsItem[], news: ParsedNews): { visible: string[], hidden: string[] } {
  return {
    visible: [...items.filter((i) => !i.hidden).map(serializeNewsItem), ...news.invalid],
    hidden: [...items.filter((i) => i.hidden).map(serializeNewsItem), ...(news.invalidHidden ?? [])],
  };
}

/** A JSON Patch operation on the Site object (the subset the news editor sends). */
export interface NewsPatchOperation {
  op: 'add' | 'remove';
  path: string;
  value?: { value: string, language: null };
}

/**
 * The JSON Patch that writes both fields (remove + add, like the Site texts
 * editor), in one request, so moving an item between them is one change.
 * has: which fields the Site has values in now.
 */
export function newsPatch(values: { visible: string[], hidden: string[] },
  has: { visible: boolean, hidden: boolean }): NewsPatchOperation[] {
  const operations: NewsPatchOperation[] = [];
  for (const [field, list, present] of [
    [NEWS_FIELD, values.visible, has.visible],
    [NEWS_HIDDEN_FIELD, values.hidden, has.hidden],
  ] as [string, string[], boolean][]) {
    if (present) {
      operations.push({ op: 'remove', path: `/metadata/${field}` });
    }
    for (const value of list) {
      operations.push({ op: 'add', path: `/metadata/${field}/-`, value: { value, language: null } });
    }
  }
  return operations;
}

/**
 * The stored form of an item (fixed key order, so unchanged items stay
 * byte-identical): "unlisted" only when true, then the unknown keys (extra).
 */
export function serializeNewsItem(item: NewsItem): string {
  const extra = Object.fromEntries(Object.entries(item.extra ?? {}).filter(([key]) => !KNOWN_KEYS.has(key)));
  return JSON.stringify({
    id: item.id,
    title: item.title.trim(),
    date: item.date,
    html: item.html,
    lang: item.lang,
    pinned: !!item.pinned,
    hidden: !!item.hidden,
    slug: item.slug,
    ...(item.unlisted ? { unlisted: true } : {}),
    ...extra,
  });
}

/** Characters all items take in the Site object (checked against NEWS_LIMITS.total). */
export function storedSize(items: NewsItem[], invalid: string[] = [], invalidHidden: string[] = []): number {
  return items.reduce((n, item) => n + serializeNewsItem(item).length, 0)
    + [...invalid, ...invalidHidden].reduce((n, v) => n + v.length, 0);
}

/** Pinned first, then newest first, then by title. Does not change the input. */
export function sortNews(items: NewsItem[]): NewsItem[] {
  return [...items].sort((a, b) =>
    Number(b.pinned) - Number(a.pinned)
    || b.date.localeCompare(a.date)
    || a.title.localeCompare(b.title));
}

/** What visitors see listed in a UI language: not hidden, not unlisted, for that language or for all; sorted. */
export function visibleNews(items: NewsItem[], lang: string): NewsItem[] {
  return sortNews(items.filter((item) => !item.hidden && !item.unlisted && (item.lang === '' || item.lang === lang)));
}

export interface NewsPage {
  items: NewsItem[];
  /** 1-based, clamped to the existing pages */
  page: number;
  pages: number;
  total: number;
}

/** One page of a list (page numbers start at 1; out of range → the nearest page). */
export function paginate(items: NewsItem[], page: number, size: number): NewsPage {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.min(Math.max(1, Math.floor(Number.isFinite(page) ? page : 1)), pages);
  return { items: items.slice((p - 1) * size, p * size), page: p, pages, total: items.length };
}

// ------------------------------------------------------------------ HTML

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: '\u00a0', colon: ':', tab: '\t', newline: '\n',
  ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', laquo: '\u00ab', raquo: '\u00bb', bdquo: '\u201e',
  rdquo: '\u201d', ldquo: '\u201c', lsquo: '\u2018', rsquo: '\u2019', copy: '\u00a9', reg: '\u00ae',
  shy: '\u00ad',
};

/** Decode character references (&amp; &#58; &#x3a; and the common named ones). */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, ref: string) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
    }
    const named = NAMED_ENTITIES[ref.toLowerCase()];
    return named ?? m;
  });
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(text: string): string {
  return escapeText(text).replace(/"/g, '&quot;');
}

/** Elements kept (with the listed attributes); everything else loses its tags but keeps its text. */
const ALLOWED: Record<string, string[]> = {
  p: [], br: [], hr: [], h2: [], h3: [], h4: [], h5: [], h6: [],
  strong: [], b: [], em: [], i: [], u: [], s: [], strike: [], del: [], ins: [], mark: [], small: [],
  sub: [], sup: [], code: [], pre: [], blockquote: [], span: [], div: [],
  ul: [], ol: ['start', 'reversed'], li: [],
  a: ['href', 'title', 'target'],
  img: ['src', 'alt', 'title', 'width', 'height'],
  figure: [], figcaption: [],
  table: [], caption: [], thead: [], tbody: [], tfoot: [], tr: [], th: ['colspan', 'rowspan', 'scope'], td: ['colspan', 'rowspan'],
};
/** h1 is the page title: headings in the text start at h2. */
const RENAMED: Record<string, string> = { h1: 'h2' };
/** Elements dropped together with their content. */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template',
  'textarea', 'select', 'svg', 'math', 'frameset', 'frame', 'noembed', 'noframes', 'xmp', 'plaintext', 'title', 'head']);
const VOID = new Set(['br', 'hr', 'img']);

/** Whether a URL may be put into href/src: http(s), mailto/tel (links only), or a path on this site. */
export function isSafeUrl(url: string, kind: 'link' | 'image'): boolean {
  // what a browser would see: references decoded, control characters and whitespace removed
  // eslint-disable-next-line no-control-regex
  const clean = decodeEntities(url).replace(/[\u0000-\u0020\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\ufeff]/g, '');
  if (!clean) {
    return false;
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(clean);
  if (scheme) {
    const s = scheme[1].toLowerCase();
    return kind === 'link' ? ['http', 'https', 'mailto', 'tel'].includes(s) : ['http', 'https'].includes(s);
  }
  // no scheme: relative path, query or fragment; not "//host" or "/\host" (another site without a scheme)
  return !/^[/\\]{2}/.test(clean);
}

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/y;
const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** Allowed attributes of an element, cleaned; null when the element must be dropped (image without a safe source). */
function cleanAttributes(tag: string, raw: string): string | null {
  const allowed = ALLOWED[tag] ?? [];
  const out: string[] = [];
  const seen = new Set<string>();
  let blank = false;
  let m: RegExpExecArray | null;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(raw))) {
    const name = m[1].toLowerCase();
    const value = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
    if (!allowed.includes(name) || seen.has(name)) {
      continue;
    }
    seen.add(name);
    if (name === 'href' && !isSafeUrl(value, 'link')) {
      continue;
    }
    if (name === 'src' && !isSafeUrl(value, 'image')) {
      continue;
    }
    if (['width', 'height', 'colspan', 'rowspan', 'start'].includes(name) && !/^\d{1,4}$/.test(value.trim())) {
      continue;
    }
    if (name === 'target') {
      blank = value.trim().toLowerCase() === '_blank';
      if (!blank) {
        continue;
      }
    }
    if (name === 'scope' && !['row', 'col', 'rowgroup', 'colgroup'].includes(value.trim().toLowerCase())) {
      continue;
    }
    out.push(name === 'reversed' ? 'reversed' : `${name}="${escapeAttr(value.trim())}"`);
  }
  if (tag === 'a' && blank) {
    out.push('rel="noopener noreferrer"');
  }
  if (tag === 'img' && !out.some((a) => a.startsWith('src='))) {
    return null;
  }
  return out.length ? ' ' + out.join(' ') : '';
}

/**
 * Allow-list sanitiser for the body of a news item. Keeps the formatting the
 * editor produces (paragraphs, headings, lists, quotes, links, images,
 * tables); drops scripts, styles, frames, forms, event handlers, style and
 * class attributes, and links/images other than http(s)/mailto/tel or paths
 * of this site. Unknown elements lose their tags but keep their text. The
 * result is well formed (open elements closed at the end).
 *
 * Angular sanitises [innerHTML] again when it is rendered; this pass is what
 * makes the result independent of that and testable.
 */
export function sanitizeNewsHtml(html: string): string {
  const src = String(html ?? '');
  const out: string[] = [];
  const open: string[] = [];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      out.push(escapeText(decodeEntities(src.slice(i))));
      break;
    }
    out.push(escapeText(decodeEntities(src.slice(i, lt))));
    i = lt;
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      i = end < 0 ? src.length : end + 3;
      continue;
    }
    if (/^<[!?]/.test(src.slice(i, i + 2))) {
      const end = src.indexOf('>', i);
      i = end < 0 ? src.length : end + 1;
      continue;
    }
    TAG_RE.lastIndex = i;
    const tagMatch = TAG_RE.exec(src);
    if (!tagMatch) {
      out.push('&lt;');
      i += 1;
      continue;
    }
    i += tagMatch[0].length;
    const closing = tagMatch[1] === '/';
    let tag = tagMatch[2].toLowerCase();
    const attrs = tagMatch[3];
    if (DROP_WITH_CONTENT.has(tag)) {
      if (!closing && !/\/\s*$/.test(attrs)) {
        const endRe = new RegExp(`</${tag}\\s*>`, 'gi');
        endRe.lastIndex = i;
        const end = endRe.exec(src);
        i = end ? end.index + end[0].length : src.length;
      }
      continue;
    }
    tag = RENAMED[tag] ?? tag;
    if (!(tag in ALLOWED)) {
      continue;
    }
    if (closing) {
      const at = open.lastIndexOf(tag);
      if (at >= 0) {
        while (open.length > at) {
          out.push(`</${open.pop()}>`);
        }
      }
      continue;
    }
    const cleaned = cleanAttributes(tag, attrs);
    if (cleaned === null) {
      continue;
    }
    out.push(`<${tag}${cleaned}>`);
    if (!VOID.has(tag)) {
      open.push(tag);
    }
  }
  while (open.length) {
    out.push(`</${open.pop()}>`);
  }
  return out.join('');
}

/** Plain text of HTML (tags removed, references decoded, whitespace collapsed). */
export function htmlToText(html: string): string {
  const withoutDropped = String(html ?? '')
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/<(script|style|template|noscript|svg|math)\b[\s\S]*?(<\/\1\s*>|$)/gi, ' ');
  return decodeEntities(withoutDropped
    .replace(/<\/?(p|div|br|li|h[1-6]|tr|td|th|blockquote|ul|ol|pre|hr|figure|figcaption)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Start of the text, cut at a word boundary, with "…" when cut. */
export function excerpt(html: string, max: number = NEWS_LIMITS.excerpt): string {
  const text = htmlToText(html);
  if (text.length <= max) {
    return text;
  }
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : text.slice(0, max)).replace(/[\s,.;:\u2013\u2014-]+$/, '') + '\u2026';
}

/** A date for people, in a UI language ("5 grudnia 2026", "December 5, 2026"); the ISO date if Intl cannot. */
export function formatNewsDate(date: string, lang: string): string {
  if (!isIsoDate(date)) {
    return date ?? '';
  }
  const [y, m, d] = date.split('-').map(Number);
  try {
    return new Intl.DateTimeFormat(lang || 'en', { dateStyle: 'long', timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, m - 1, d)));
  } catch (e) {
    if (e instanceof RangeError) {
      return date; // unknown language tag
    }
    throw e;
  }
}
