// dspace-iplweb citation export (docs/citation.md): the logic, without
// Angular, so that it can be unit-tested (images/frontend/citation/test).
//
// An item's DSpace metadata becomes one CSL-JSON record; citation-js
// (loaded only when the dialog opens, citation-render.ts) turns it into a
// formatted reference (CSL styles bundled with the image, no requests to
// other sites) or into a BibTeX / RIS / CSL-JSON file.

/** What a style produces. */
export type CitationKind = 'csl' | 'bibtex' | 'ris' | 'csl-json';

export interface CitationStyle {
  /** Name in the settings (citationExport.styles, citationExport.defaultStyle). */
  key: string;
  /** Shown in the format menu: a proper name, or a translation key (starts with "iplweb."). */
  label: string;
  kind: CitationKind;
  /** CSL style file in assets/iplweb-citation/styles/ (kind "csl"). */
  file?: string;
  /** Extension of the downloaded file. */
  extension: string;
  /** MIME type of the downloaded file. */
  mime: string;
}

const TEXT = 'text/plain;charset=utf-8';

/** Every format the dialog can offer, in menu order. */
export const CITATION_STYLES: readonly CitationStyle[] = [
  { key: 'apa', label: 'APA 7', kind: 'csl', file: 'apa.csl', extension: 'txt', mime: TEXT },
  { key: 'mla', label: 'MLA 9', kind: 'csl', file: 'modern-language-association.csl', extension: 'txt', mime: TEXT },
  { key: 'chicago', label: 'iplweb.citation.style.chicago', kind: 'csl', file: 'chicago-author-date.csl', extension: 'txt', mime: TEXT },
  { key: 'harvard', label: 'iplweb.citation.style.harvard', kind: 'csl', file: 'harvard-cite-them-right.csl', extension: 'txt', mime: TEXT },
  { key: 'ieee', label: 'IEEE', kind: 'csl', file: 'ieee.csl', extension: 'txt', mime: TEXT },
  { key: 'vancouver', label: 'iplweb.citation.style.vancouver', kind: 'csl', file: 'nlm-citation-sequence.csl', extension: 'txt', mime: TEXT },
  { key: 'iso690', label: 'iplweb.citation.style.iso690', kind: 'csl', file: 'iso690-author-date-en.csl', extension: 'txt', mime: TEXT },
  { key: 'iso690-numeric', label: 'iplweb.citation.style.iso690-numeric', kind: 'csl', file: 'iso690-numeric-en.csl', extension: 'txt', mime: TEXT },
  { key: 'bibtex', label: 'BibTeX', kind: 'bibtex', extension: 'bib', mime: 'application/x-bibtex;charset=utf-8' },
  { key: 'ris', label: 'iplweb.citation.style.ris', kind: 'ris', extension: 'ris', mime: 'application/x-research-info-systems;charset=utf-8' },
  { key: 'csl-json', label: 'CSL-JSON', kind: 'csl-json', extension: 'json', mime: 'application/vnd.citationstyles.csl+json;charset=utf-8' },
];

// ---------------------------------------------------------------- settings

export interface CitationSettings {
  enabled: boolean;
  /** The formats offered, in menu order (never empty). */
  styles: CitationStyle[];
  /** The format selected when the visitor has not chosen one yet (one of styles). */
  defaultStyle: string;
}

export const CITATION_DEFAULTS = { enabled: true, defaultStyle: 'apa', styles: '' };

function bool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string' && /^(true|false)$/i.test(value.trim())) {
    return value.trim().toLowerCase() === 'true';
  }
  return fallback;
}

/** Splits a list of style names ("apa, mla ieee"), the YAML list form too. */
function styleKeys(value: unknown): string[] {
  const parts = Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(/[\s,;]+/) : [];
  return parts.map((p) => p.trim().toLowerCase()).filter(Boolean);
}

/**
 * citationExport.* of the UI configuration. styles: the formats offered, in
 * the given order (unknown names are skipped; none: all formats);
 * defaultStyle must be one of them (otherwise the first one).
 */
export function citationSettings(config: unknown): CitationSettings {
  const raw = ((config as { citationExport?: Record<string, unknown> } | undefined)?.citationExport) ?? {};
  const keys = styleKeys(raw.styles);
  const chosen: CitationStyle[] = [];
  for (const key of keys) {
    const style = CITATION_STYLES.find((s) => s.key === key);
    if (style && !chosen.includes(style)) {
      chosen.push(style);
    }
  }
  const styles = chosen.length ? chosen : [...CITATION_STYLES];
  const wanted = typeof raw.defaultStyle === 'string' ? raw.defaultStyle.trim().toLowerCase() : CITATION_DEFAULTS.defaultStyle;
  const defaultStyle = styles.some((s) => s.key === wanted) ? wanted : styles[0].key;
  return { enabled: bool(raw.enabled, CITATION_DEFAULTS.enabled), styles, defaultStyle };
}

/** The format to show first: the visitor's last choice if still offered, else the default. */
export function initialStyle(settings: CitationSettings, saved: string | null | undefined): CitationStyle {
  return settings.styles.find((s) => s.key === saved)
    ?? settings.styles.find((s) => s.key === settings.defaultStyle)
    ?? settings.styles[0];
}

/** localStorage key of the visitor's last format. */
export const STORAGE_KEY = 'dsIplwebCitationStyle';

/** CSL locale for the UI language: Polish terms for Polish, English otherwise. */
export function cslLocale(language: string | null | undefined): 'pl-PL' | 'en-US' {
  return /^pl\b/i.test(language ?? '') ? 'pl-PL' : 'en-US';
}

/** Entity types that are not publications: no "Cite" button on their pages. */
const NOT_CITABLE = new Set(['person', 'orgunit', 'project', 'funding', 'journal', 'journalvolume', 'journalissue']);

/** Whether an item of this entity type (dspace.entity.type, none for plain items) can be cited. */
export function isCitable(entityType: string | null | undefined): boolean {
  return !NOT_CITABLE.has((entityType ?? '').trim().toLowerCase());
}

// ------------------------------------------------------- metadata → CSL-JSON

/** DSpace metadata as in the REST API / Item.metadata: field → values. */
export type Metadata = Record<string, readonly { value?: string | null }[] | undefined>;

export interface CslName {
  family?: string;
  given?: string;
  suffix?: string;
  literal?: string;
}

export interface CslDate {
  'date-parts'?: number[][];
  raw?: string;
}

/** The CSL-JSON fields the export fills. */
export interface CslItem {
  id: string;
  type: string;
  title?: string;
  author?: CslName[];
  editor?: CslName[];
  issued?: CslDate;
  publisher?: string;
  'container-title'?: string;
  'collection-title'?: string;
  'collection-number'?: string;
  volume?: string;
  issue?: string;
  page?: string;
  DOI?: string;
  ISBN?: string;
  ISSN?: string;
  URL?: string;
  abstract?: string;
  keyword?: string;
  language?: string;
  genre?: string;
}

/** Field lists, first match wins (DSpace's default registries, OpenAIRE and entity virtual metadata). */
export const FIELDS = {
  title: ['dc.title'],
  author: ['dc.contributor.author', 'dc.creator'],
  editor: ['dc.contributor.editor'],
  issued: ['dc.date.issued', 'dc.date.created'],
  publisher: ['dc.publisher'],
  container: ['dc.relation.ispartof', 'journal.title', 'dc.relation.journal', 'dc.source'],
  series: ['dc.relation.ispartofseries'],
  volume: ['publicationvolume.volumeNumber', 'oaire.citation.volume', 'dc.citation.volume'],
  issue: ['publicationissue.issueNumber', 'oaire.citation.issue', 'dc.citation.issue'],
  startPage: ['oaire.citation.startPage', 'dc.citation.spage'],
  endPage: ['oaire.citation.endPage', 'dc.citation.epage'],
  doi: ['dc.identifier.doi'],
  isbn: ['dc.identifier.isbn'],
  issn: ['dc.identifier.issn', 'creativeworkseries.issn', 'journal.identifier.issn'],
  uri: ['dc.identifier.uri'],
  otherIdentifiers: ['dc.identifier', 'dc.identifier.other', 'dc.identifier.citation'],
  abstract: ['dc.description.abstract'],
  subject: ['dc.subject'],
  language: ['dc.language.iso', 'dc.language'],
  type: ['dc.type'],
  entityType: ['dspace.entity.type'],
} as const;

function values(md: Metadata, fields: readonly string[]): string[] {
  const out: string[] = [];
  for (const field of fields) {
    for (const mv of md[field] ?? []) {
      const v = (mv?.value ?? '').trim();
      if (v && !out.includes(v)) {
        out.push(v);
      }
    }
  }
  return out;
}

function first(md: Metadata, fields: readonly string[]): string | undefined {
  for (const field of fields) {
    const v = values(md, [field])[0];
    if (v) {
      return v;
    }
  }
  return undefined;
}

/**
 * A personal name as DSpace stores it ("Family, Given", sometimes
 * "Family, Given, Jr."). A name without a comma (an institution, or a name
 * typed in natural order) is kept as written: splitting it would turn
 * "World Health Organization" into Organization, W. H.
 */
export function parseName(name: string): CslName {
  const parts = name.split(',').map((p) => p.trim());
  if (parts.length >= 2 && parts[0] && parts[1]) {
    const out: CslName = { family: parts[0], given: parts[1] };
    if (parts[2]) {
      out.suffix = parts.slice(2).join(', ');
    }
    return out;
  }
  return { literal: name.replace(/,\s*$/, '').trim() };
}

/** "2024", "2024-03", "2024-03-15", "2024-03-15T10:00:00Z" without time zone shifts; other text: the year in it, else raw. */
export function parseDate(text: string): CslDate {
  const m = /^\s*(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/.exec(text);
  if (m) {
    const parts = [Number(m[1])];
    if (m[2] && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
      parts.push(Number(m[2]));
      if (m[3] && Number(m[3]) >= 1 && Number(m[3]) <= 31) {
        parts.push(Number(m[3]));
      }
    }
    return { 'date-parts': [parts] };
  }
  const year = /\b(\d{4})\b/.exec(text);
  return year ? { 'date-parts': [[Number(year[1])]] } : { raw: text.trim() };
}

const DOI_RE = /\b(10\.\d{4,9}\/\S+)/;

/** The bare DOI ("10.1234/abc") from "doi:10…", "https://doi.org/10…" or the DOI itself; undefined when there is none. */
export function normalizeDoi(text: string | undefined): string | undefined {
  const m = DOI_RE.exec(text ?? '');
  return m ? decodeURIComponentSafe(m[1]).replace(/[.,;]+$/, '') : undefined;
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch (e) {
    if (e instanceof URIError) {
      return text; // not percent-encoded after all: keep as written
    }
    throw e;
  }
}

/** dc.type values (DSpace's default list, COAR resource types, common variants; any case) → CSL item types. */
const TYPES: [RegExp, string][] = [
  [/^(journal )?article|^research article|^review article|^editorial|^letter to the editor|^data paper|^journal contribution|^artykuł/i, 'article-journal'],
  [/^preprint|^working paper/i, 'article'],
  [/^(book (chapter|part)|chapter|part of book|rozdział)/i, 'chapter'],
  [/^(book|monograph|edited book|edited volume|książka|monografia)/i, 'book'],
  [/^(conference (paper|object|proceedings|poster|contribution)|proceedings|poster|presentation|lecture|referat)/i, 'paper-conference'],
  [/^(\w+ )?thesis|^dissertation|^praca (doktorska|magisterska|licencjacka|dyplomowa)|^rozprawa/i, 'thesis'],
  [/^(technical |research )?report|^raport/i, 'report'],
  [/^dataset|^data set|^zbiór danych/i, 'dataset'],
  [/^software|^computer program|^oprogramowanie/i, 'software'],
  [/^(image|photograph|plan or blueprint)/i, 'graphic'],
  [/^map/i, 'map'],
  [/^(video|film|recording, (acoustical|musical|oral))/i, 'motion_picture'],
  [/^musical score/i, 'musical_score'],
  [/^patent/i, 'patent'],
  [/^review/i, 'review'],
  [/^(learning object|other)/i, 'document'],
];

/**
 * The CSL item type: dc.type first, then the entity type; a plain item is a
 * journal article when it names a journal, a book when it has a publisher or
 * an ISBN, otherwise a generic document.
 */
export function cslType(md: Metadata): string {
  const type = first(md, FIELDS.type);
  if (type) {
    for (const [re, csl] of TYPES) {
      if (re.test(type)) {
        return csl;
      }
    }
  }
  const entity = (first(md, FIELDS.entityType) ?? '').toLowerCase();
  if (entity === 'dataset') {
    return 'dataset';
  }
  if (first(md, ['journal.title']) || first(md, FIELDS.volume) || first(md, FIELDS.issue)) {
    return 'article-journal';
  }
  if (first(md, FIELDS.container)) {
    return entity === 'publication' ? 'article-journal' : 'chapter';
  }
  if (first(md, FIELDS.isbn) || first(md, FIELDS.publisher)) {
    return 'book';
  }
  return 'document';
}

/** Page range from the start/end page fields ("12" + "34" → "12-34"). */
function pages(md: Metadata): string | undefined {
  const start = first(md, FIELDS.startPage);
  const end = first(md, FIELDS.endPage);
  if (start && end && start !== end) {
    return `${start}-${end}`;
  }
  return start ?? end;
}

/**
 * One item as CSL-JSON. url: the address used when the item has no
 * dc.identifier.uri (the item page).
 */
export function itemToCsl(md: Metadata, id: string, url?: string): CslItem {
  const csl: CslItem = { id, type: cslType(md) };
  const set = <K extends keyof CslItem>(key: K, value: CslItem[K] | undefined) => {
    if (value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)) {
      csl[key] = value;
    }
  };
  set('title', first(md, FIELDS.title));
  set('author', values(md, FIELDS.author).map(parseName));
  // Edited volumes often have editors and no authors; CSL styles then put the
  // editors in the author position with "(Ed.)" / "(red.)".
  set('editor', values(md, FIELDS.editor).map(parseName));
  const issued = first(md, FIELDS.issued);
  set('issued', issued ? parseDate(issued) : undefined);
  set('publisher', first(md, FIELDS.publisher));
  set('container-title', first(md, FIELDS.container));
  const series = first(md, FIELDS.series);
  if (series) {
    // DSpace's submission form stores "Series name;number"
    const [name, number] = series.split(';').map((s) => s.trim());
    set('collection-title', name);
    set('collection-number', number);
  }
  set('volume', first(md, FIELDS.volume));
  set('issue', first(md, FIELDS.issue));
  set('page', pages(md));
  const doi = normalizeDoi(first(md, FIELDS.doi))
    ?? values(md, [...FIELDS.otherIdentifiers, ...FIELDS.uri]).map(normalizeDoi).find(Boolean);
  set('DOI', doi);
  set('ISBN', first(md, FIELDS.isbn));
  set('ISSN', first(md, FIELDS.issn));
  const uri = values(md, FIELDS.uri).find((u) => /^https?:\/\//i.test(u) && !normalizeDoi(u));
  set('URL', uri ?? url);
  set('abstract', first(md, FIELDS.abstract));
  const subjects = values(md, FIELDS.subject);
  set('keyword', subjects.length ? subjects.join(', ') : undefined);
  set('language', first(md, FIELDS.language));
  if (csl.type === 'article-journal' && !csl['container-title']) {
    // "Journal article" without the journal: styles would print empty
    // journal parts (". ." in ISO 690)
    csl.type = 'article';
  }
  if (csl.type === 'thesis') {
    set('genre', first(md, FIELDS.type));
  }
  return csl;
}

/** What a citation needs and the item lacks (translation keys under iplweb.citation.missing.). */
export type MissingField = 'title' | 'author' | 'issued';

/** Missing parts: a title, at least one author or editor, a date. */
export function missingFields(csl: CslItem): MissingField[] {
  const out: MissingField[] = [];
  if (!csl.title) {
    out.push('title');
  }
  if (!csl.author?.length && !csl.editor?.length) {
    out.push('author');
  }
  if (!csl.issued) {
    out.push('issued');
  }
  return out;
}

// ------------------------------------------------------------------- output

/** Download file name: the title in ASCII (Polish letters folded), at most 60 characters. */
export function citationFilename(title: string | undefined, style: CitationStyle): string {
  const base = (title ?? '')
    .replace(/[łŁ]/g, (c) => (c === 'ł' ? 'l' : 'L'))
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  const suffix = style.kind === 'csl' ? `-${style.key}` : '';
  return `${base || 'citation'}${suffix}.${style.extension}`;
}

/** CSL-JSON file contents (an array, as reference managers expect). */
export function cslJson(csl: CslItem): string {
  return JSON.stringify([csl], null, 2) + '\n';
}

// ---------------------------------------------------------------- clipboard

/** The parts of `navigator` / `window` copying uses (stubs in the tests). */
export interface ClipboardEnv {
  clipboard?: {
    writeText?: (text: string) => Promise<void>;
    write?: (items: unknown[]) => Promise<void>;
  };
  /** window.ClipboardItem, where the browser has it */
  ClipboardItem?: new (items: Record<string, Blob>) => unknown;
}

/** Errors the Clipboard API rejects with when copying is not allowed (no permission, page not focused). */
const CLIPBOARD_REFUSED = new Set(['NotAllowedError', 'SecurityError', 'DataError', 'NotSupportedError']);

function refused(error: unknown): boolean {
  const name = (error as { name?: unknown })?.name;
  return typeof name === 'string' && CLIPBOARD_REFUSED.has(name);
}

/**
 * Copies a citation: formatted (HTML, keeps italics when pasted into a word
 * processor) together with plain text where the browser can, plain text
 * otherwise. false: the browser refused, the visitor has to copy by hand.
 */
export async function copyCitation(env: ClipboardEnv, text: string, html?: string): Promise<boolean> {
  const clipboard = env.clipboard;
  if (html && typeof clipboard?.write === 'function' && typeof env.ClipboardItem === 'function') {
    try {
      await clipboard.write([new env.ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' }),
      })]);
      return true;
    } catch (error) {
      if (!refused(error)) {
        throw error;
      }
      // some browsers refuse text/html: try plain text below
    }
  }
  if (typeof clipboard?.writeText !== 'function') {
    return false;
  }
  try {
    await clipboard.writeText(text);
    return true;
  } catch (error) {
    if (refused(error)) {
      return false;
    }
    throw error;
  }
}
