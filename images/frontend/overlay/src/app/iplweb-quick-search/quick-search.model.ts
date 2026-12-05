// dspace-iplweb quick search ("/" in the header, docs/quick-search.md): the
// logic without Angular, unit tested in images/frontend/quick-search/test:
// settings, the REST requests of one query, reading their answers into result
// groups, highlighting the matched text, moving through the results with the
// keyboard and the visitor's recent searches.

/** Settings (search.quickSearch in the UI configuration). */
export interface QuickSearchSettings {
  /** the overlay is on; off: the header magnifier opens the search page */
  enabled: boolean;
  /** results shown in each group */
  resultsPerGroup: number;
}

export const QUICK_SEARCH_DEFAULTS: QuickSearchSettings = { enabled: true, resultsPerGroup: 10 };
/** characters typed before the first search */
export const MIN_QUERY_LENGTH = 2;
/** pause after the last key press before searching (ms) */
export const DEBOUNCE_MS = 200;
export const MAX_RESULTS_PER_GROUP = 50;
export const MAX_RECENT = 5;

/** search.quickSearch from the UI configuration, anything invalid → the default. */
export function quickSearchSettings(config: unknown): QuickSearchSettings {
  const qs = (config as { search?: { quickSearch?: { enabled?: unknown, resultsPerGroup?: unknown } } })?.search?.quickSearch;
  const enabled = qs?.enabled === false || qs?.enabled === 'false' ? false : QUICK_SEARCH_DEFAULTS.enabled;
  const n = Number(qs?.resultsPerGroup ?? QUICK_SEARCH_DEFAULTS.resultsPerGroup);
  const resultsPerGroup = Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_RESULTS_PER_GROUP) : QUICK_SEARCH_DEFAULTS.resultsPerGroup;
  return { enabled, resultsPerGroup };
}

// ------------------------------------------------------------------ text

const FOLD_EXTRA: Record<string, string> = { 'ł': 'l', 'Ł': 'l', 'ß': 's', 'ø': 'o', 'Ø': 'o', 'đ': 'd', 'Đ': 'd', 'æ': 'a', 'Æ': 'a', 'œ': 'o', 'Œ': 'o' };

/** One character lower-cased without diacritics (always one character, so indexes stay put). */
function foldChar(ch: string): string {
  if (FOLD_EXTRA[ch]) {
    return FOLD_EXTRA[ch];
  }
  const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return (base.length === 1 ? base : ch).toLowerCase().charAt(0) || ch;
}

/** Lower case without diacritics, same length as the input ("Łódź" → "lodz"). */
export function fold(text: string): string {
  let out = '';
  for (const ch of text) {
    // characters outside the BMP count twice in indexes: keep their length
    out += ch.length === 1 ? foldChar(ch) : ch;
  }
  return out;
}

/** Characters with a meaning in the Solr query syntax. */
const SOLR_SPECIAL = /[+\-&|!(){}[\]^"~*?:\\/]/g;

/** Words of a query, cleaned of Solr syntax, lower case. */
export function queryTokens(query: string): string[] {
  return query.replace(SOLR_SPECIAL, ' ').toLowerCase().split(/\s+/).filter(Boolean);
}

/** Whether a query is long enough to search. */
export function isSearchable(query: string): boolean {
  return query.trim().length >= MIN_QUERY_LENGTH && queryTokens(query).length > 0;
}

/**
 * The discovery query for what was typed: the words, the last one also as a
 * prefix ("symplec" finds "symplectic"), without Solr syntax so that no input
 * makes the search fail. Lower case keeps AND/OR/NOT words from being operators.
 */
export function discoveryQuery(query: string): string {
  const tokens = queryTokens(query);
  if (!tokens.length) {
    return '';
  }
  const last = tokens[tokens.length - 1];
  const head = tokens.slice(0, -1);
  return [...head, last.length >= 2 ? `(${last} OR ${last}*)` : last].join(' ');
}

/** A piece of a highlighted text. */
export interface Segment {
  text: string;
  match: boolean;
}

/** The text cut into matched and unmatched pieces (words of the query, case and diacritics ignored). */
export function highlight(text: string, query: string): Segment[] {
  if (!text) {
    return [];
  }
  const folded = fold(text);
  const words = [...new Set(fold(query).replace(SOLR_SPECIAL, ' ').split(/\s+/).filter((w) => w.length >= 1))];
  const marks: boolean[] = new Array(text.length).fill(false);
  for (const word of words) {
    // the search finds other forms of a word ("repository" → "Repositories",
    // "ekonomia" → "ekonomii"): with no exact match, a shorter stem of it
    let stem = word;
    while (!folded.includes(stem) && stem.length > Math.max(5, Math.ceil(word.length * 0.7))) {
      stem = stem.slice(0, -1);
    }
    if (!folded.includes(stem)) {
      continue;
    }
    for (let at = folded.indexOf(stem); at >= 0; at = folded.indexOf(stem, at + stem.length)) {
      for (let i = at; i < at + stem.length; i++) {
        marks[i] = true;
      }
    }
  }
  const out: Segment[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.match === marks[i]) {
      last.text += text[i];
    } else {
      out.push({ text: text[i], match: marks[i] });
    }
  }
  return out;
}

// -------------------------------------------------------------- requests

export type GroupId = 'items' | 'authors' | 'containers' | 'subjects';
export const GROUP_ORDER: GroupId[] = ['items', 'authors', 'containers', 'subjects'];

export type RequestId = 'items' | 'persons' | 'authorNames' | 'containers' | 'subjects';

export interface QuickSearchRequest {
  id: RequestId;
  url: string;
  /** the same search without the entity type filter, when the repository has no such filter (HTTP 400/422) */
  fallbackUrl?: string;
}

function url(base: string, path: string, params: [string, string][]): string {
  const qs = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return `${base.replace(/\/+$/, '')}/api/${path}?${qs}`;
}

/**
 * The REST requests of one query (run together; each one fills a group):
 * items (without Person entities), Person entities, author names (author
 * facet, by prefix), communities and collections, subjects (subject facet,
 * by prefix). `restBase` is the REST URL ending in /server.
 */
export function quickSearchRequests(restBase: string, query: string, size: number): QuickSearchRequest[] {
  const q = discoveryQuery(query);
  const prefix = query.trim();
  const n = String(size);
  const objects = 'discover/search/objects';
  return [
    {
      id: 'items',
      url: url(restBase, objects, [['query', q], ['dsoType', 'ITEM'], ['f.entityType', 'Person,notequals'], ['size', n]]),
      fallbackUrl: url(restBase, objects, [['query', q], ['dsoType', 'ITEM'], ['size', n]]),
    },
    { id: 'persons', url: url(restBase, objects, [['query', q], ['dsoType', 'ITEM'], ['f.entityType', 'Person,equals'], ['size', n]]) },
    { id: 'authorNames', url: url(restBase, 'discover/facets/author', [['prefix', prefix], ['size', n]]) },
    { id: 'containers', url: url(restBase, objects, [['query', q], ['dsoType', 'COMMUNITY'], ['dsoType', 'COLLECTION'], ['size', n]]) },
    { id: 'subjects', url: url(restBase, 'discover/facets/subject', [['prefix', prefix], ['size', n]]) },
  ];
}

// -------------------------------------------------------------- answers

type Metadata = Record<string, { value: string }[] | undefined>;

interface Dso {
  uuid: string;
  type: string;
  name?: string | null;
  metadata?: Metadata;
}

interface FacetValue {
  label: string;
  count?: number;
}

/** One result row. */
export interface QuickSearchResult {
  /** DOM id (aria-activedescendant) */
  id: string;
  group: GroupId;
  title: Segment[];
  /** plain title, for the accessible name */
  label: string;
  /** second line (authors, year; job title; ...), highlighted like the title */
  detail: Segment[];
  /** small type label: an i18n key (iplweb.quick-search.type.*) or an entity type */
  badge: string;
  /** count of items (facet values) */
  count?: number;
  /** router link and query parameters */
  path: string;
  queryParams?: Record<string, string>;
}

export interface QuickSearchGroup {
  id: GroupId;
  results: QuickSearchResult[];
}

function first(md: Metadata | undefined, ...keys: string[]): string {
  for (const key of keys) {
    const v = md?.[key]?.find((m) => m?.value)?.value;
    if (v) {
      return v;
    }
  }
  return '';
}

function all(md: Metadata | undefined, ...keys: string[]): string[] {
  return keys.flatMap((k) => (md?.[k] ?? []).map((m) => m?.value).filter((v): v is string => !!v));
}

/** The objects of a discover/search/objects answer. */
export function searchObjects(json: unknown): Dso[] {
  const objects = (json as { _embedded?: { searchResult?: { _embedded?: { objects?: unknown[] } } } })
    ?._embedded?.searchResult?._embedded?.objects ?? [];
  return objects
    .map((o) => (o as { _embedded?: { indexableObject?: Dso } })?._embedded?.indexableObject)
    .filter((d): d is Dso => !!d && typeof d.uuid === 'string');
}

/** Total of a discover/search/objects answer. */
export function searchTotal(json: unknown): number {
  const n = (json as { _embedded?: { searchResult?: { page?: { totalElements?: number } } } })
    ?._embedded?.searchResult?.page?.totalElements;
  return typeof n === 'number' ? n : 0;
}

/** The values of a discover/facets/<name> answer. */
export function facetValues(json: unknown): FacetValue[] {
  const values = (json as { _embedded?: { values?: unknown[] } })?._embedded?.values ?? [];
  return values
    .map((v) => v as FacetValue)
    .filter((v) => v && typeof v.label === 'string' && v.label.trim() !== '');
}

/** Item page path, like upstream getItemPageRoute (entity pages, custom URLs). */
export function itemPath(item: Dso): string {
  const type = first(item.metadata, 'dspace.entity.type');
  const id = first(item.metadata, 'dspace.customurl') || item.uuid;
  return type ? `/entities/${encodeURIComponent(type.toLowerCase())}/${id}` : `/items/${id}`;
}

function year(date: string): string {
  const m = /^\d{4}/.exec(date);
  return m ? m[0] : '';
}

function personName(p: Dso): string {
  const family = first(p.metadata, 'person.familyName');
  const given = first(p.metadata, 'person.givenName');
  if (family) {
    return given ? `${family}, ${given}` : family;
  }
  return first(p.metadata, 'dc.title') || p.name || '';
}

/** Item row: title, then up to three authors and the year. */
export function itemResult(item: Dso, query: string, index: number): QuickSearchResult {
  const title = first(item.metadata, 'dc.title') || item.name || first(item.metadata, 'organization.legalName', 'dc.identifier.uri') || item.uuid;
  const authors = all(item.metadata, 'dc.contributor.author', 'dc.creator');
  const names = authors.slice(0, 3).join('; ') + (authors.length > 3 ? ' …' : '');
  const y = year(first(item.metadata, 'dc.date.issued'));
  const type = first(item.metadata, 'dspace.entity.type');
  return {
    id: `qs-items-${index}`,
    group: 'items',
    title: highlight(title, query),
    label: title,
    detail: highlight([names, y].filter(Boolean).join(' · '), query),
    badge: type && type !== 'Publication' ? type : '',
    path: itemPath(item),
  };
}

/** Person entity row (in the authors group). */
export function personResult(p: Dso, query: string, index: number): QuickSearchResult {
  const name = personName(p) || p.uuid;
  return {
    id: `qs-authors-${index}`,
    group: 'authors',
    title: highlight(name, query),
    label: name,
    detail: highlight([first(p.metadata, 'person.jobTitle'), first(p.metadata, 'person.affiliation.name')].filter(Boolean).join(' · '), query),
    badge: 'iplweb.quick-search.type.person',
    path: itemPath(p),
  };
}

/** Author name from the author facet: the search filtered to that author. */
export function authorResult(v: FacetValue, query: string, index: number): QuickSearchResult {
  return {
    id: `qs-authors-${index}`,
    group: 'authors',
    title: highlight(v.label, query),
    label: v.label,
    detail: [],
    badge: '',
    count: v.count,
    path: '/search',
    queryParams: { 'f.author': `${v.label},equals` },
  };
}

export function containerResult(d: Dso, query: string, index: number): QuickSearchResult {
  const name = first(d.metadata, 'dc.title') || d.name || d.uuid;
  const community = d.type === 'community';
  return {
    id: `qs-containers-${index}`,
    group: 'containers',
    title: highlight(name, query),
    label: name,
    detail: [],
    badge: community ? 'iplweb.quick-search.type.community' : 'iplweb.quick-search.type.collection',
    path: `/${community ? 'communities' : 'collections'}/${d.uuid}`,
  };
}

export function subjectResult(v: FacetValue, query: string, index: number): QuickSearchResult {
  return {
    id: `qs-subjects-${index}`,
    group: 'subjects',
    title: highlight(v.label, query),
    label: v.label,
    detail: [],
    badge: '',
    count: v.count,
    path: '/search',
    queryParams: { 'f.subject': `${v.label},equals` },
  };
}

/**
 * Facet values in the order a person expects: the whole value typed, then
 * values starting with it, then a word starting with it, then the rest; more
 * items first within each.
 */
export function rankFacetValues<T extends FacetValue>(values: T[], query: string): T[] {
  const q = fold(query.trim());
  const rank = (label: string): number => {
    const f = fold(label);
    if (f === q) {
      return 0;
    }
    if (f.startsWith(q)) {
      return 1;
    }
    if (new RegExp(`(^|[\\s,.;'’-])${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(f)) {
      return 2;
    }
    return 3;
  };
  return values
    .map((v, i) => ({ v, i, r: rank(v.label) }))
    .sort((a, b) => a.r - b.r || (b.v.count ?? 0) - (a.v.count ?? 0) || a.i - b.i)
    .map((x) => x.v);
}

/** Answers of the requests (undefined: failed or not run). */
export type QuickSearchAnswers = Partial<Record<RequestId, unknown>>;

/** The result groups of one query, empty groups left out, in GROUP_ORDER. */
export function buildGroups(answers: QuickSearchAnswers, query: string, size: number): QuickSearchGroup[] {
  const items = searchObjects(answers.items)
    .filter((d) => first(d.metadata, 'dspace.entity.type') !== 'Person')
    .slice(0, size)
    .map((d, i) => itemResult(d, query, i));

  const persons = searchObjects(answers.persons).slice(0, size).map((p, i) => personResult(p, query, i));
  const seen = new Set(persons.map((p) => fold(p.label)));
  const names = rankFacetValues(facetValues(answers.authorNames), query)
    .filter((v) => !seen.has(fold(v.label)));
  const authors = [...persons, ...names.map((v, i) => authorResult(v, query, persons.length + i))].slice(0, size);

  const containers = searchObjects(answers.containers).slice(0, size).map((d, i) => containerResult(d, query, i));
  const subjects = rankFacetValues(facetValues(answers.subjects), query).slice(0, size)
    .map((v, i) => subjectResult(v, query, i));

  const groups: Record<GroupId, QuickSearchResult[]> = { items, authors, containers, subjects };
  return GROUP_ORDER.filter((g) => groups[g].length).map((g) => ({ id: g, results: groups[g] }));
}

// -------------------------------------------------------------- keyboard

/**
 * Next active result after a key: ArrowDown/ArrowUp move through all results
 * (wrapping around), Tab / Shift+Tab jump to the first result of the next /
 * previous group, Home/End are left to the input. -1 = none active.
 * Returns null when the key is not ours (the browser handles it).
 */
export function moveActive(groupSizes: number[], active: number, key: string, shift = false): number | null {
  const total = groupSizes.reduce((a, b) => a + b, 0);
  if (!total) {
    return null;
  }
  if (key === 'ArrowDown') {
    return active < 0 || active >= total - 1 ? 0 : active + 1;
  }
  if (key === 'ArrowUp') {
    return active <= 0 ? total - 1 : active - 1;
  }
  if (key === 'Tab') {
    const starts: number[] = [];
    let at = 0;
    for (const n of groupSizes) {
      if (n > 0) {
        starts.push(at);
      }
      at += n;
    }
    const current = active < 0 ? -1 : starts.filter((s) => s <= active).length - 1;
    if (shift) {
      return current <= 0 ? starts[starts.length - 1] : starts[current - 1];
    }
    return current < 0 || current >= starts.length - 1 ? starts[0] : starts[current + 1];
  }
  return null;
}

// ---------------------------------------------------------- recent searches

/** The list with the query added in front (no duplicates, case ignored, at most MAX_RECENT). */
export function addRecent(list: string[], query: string): string[] {
  const q = query.trim();
  if (!isSearchable(q)) {
    return list;
  }
  return [q, ...list.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, MAX_RECENT);
}

/** A stored recent-searches value, anything unexpected → []. */
export function parseRecent(stored: string | null): string[] {
  if (!stored) {
    return [];
  }
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch (e) {
    if (e instanceof SyntaxError) {
      return []; // not ours, or damaged: start again
    }
    throw e;
  }
  return Array.isArray(value)
    ? value.filter((x): x is string => typeof x === 'string' && isSearchable(x)).slice(0, MAX_RECENT)
    : [];
}

// --------------------------------------------------------------- shortcut

/** Whether a "/" key press is for the quick search, not typed into a field. */
export function isShortcut(event: { key: string, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean, defaultPrevented?: boolean, isComposing?: boolean },
  target: { tagName?: string, isContentEditable?: boolean, closest?: (s: string) => unknown } | null): boolean {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || event.isComposing) {
    return false;
  }
  const tag = (target?.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
    return false;
  }
  // inside an open dialog or a code editor (CodeMirror is contenteditable, its parts may not be)
  return !(target?.closest && (target.closest('[role="dialog"], .cm-editor, [contenteditable="true"]')));
}
