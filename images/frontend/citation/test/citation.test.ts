// Unit tests of the citation export: settings, DSpace metadata → CSL-JSON
// (authors/editors, dates, DOI, ISBN/ISSN, journal, volume/issue/pages,
// publisher, item types), missing fields, file names, copying, and the
// formatting of every format with the bundled CSL styles and locales.
// Run: cd images/frontend/citation && npm ci && npm test
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import * as core from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import '@citation-js/plugin-csl';
import '@citation-js/plugin-ris';
import JSON5 from 'json5';

import {
  CitationJs,
  renderCitation,
} from '../../overlay/src/app/iplweb-citation/citation-render';
import {
  CITATION_STYLES,
  citationFilename,
  citationSettings,
  copyCitation,
  cslJson,
  cslLocale,
  cslType,
  initialStyle,
  isCitable,
  itemToCsl,
  missingFields,
  normalizeDoi,
  parseDate,
  parseName,
} from '../../overlay/src/app/iplweb-citation/citation.model';

const HERE = join(__dirname, '..');
const cjs = core as unknown as CitationJs;
const read = (path: string) => readFile(join(HERE, 'assets', path), 'utf8');
const style = (key: string) => CITATION_STYLES.find((s) => s.key === key)!;

const md = (o: Record<string, string | string[]>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).map((value) => ({ value }))]));

const ARTICLE = md({
  'dc.title': 'Ochrona danych osobowych w praktyce',
  'dc.contributor.author': ['Kowalska, Anna', 'Nowak, Jan'],
  'dc.date.issued': '2023-05-10',
  'dc.relation.ispartof': 'Przegląd Prawniczy',
  'oaire.citation.volume': '12',
  'oaire.citation.issue': '3',
  'oaire.citation.startPage': '45',
  'oaire.citation.endPage': '67',
  'dc.identifier.doi': 'https://doi.org/10.1234/pp.2023.003',
  'dc.identifier.issn': '1234-5678',
  'dc.identifier.uri': 'https://repository.example.org/handle/123456789/42',
  'dc.language.iso': 'pl',
  'dc.type': 'Article',
});

const EDITED_BOOK = md({
  'dc.title': 'Studia nad prawem',
  'dc.contributor.editor': ['Wiśniewski, Piotr', 'Zielińska, Ewa'],
  'dc.date.issued': '2020',
  'dc.publisher': 'Wydawnictwo Przykładowe',
  'dc.identifier.isbn': '978-83-0000-000-0',
  'dc.type': 'Book',
});

describe('settings', () => {
  it('all formats, APA first, when nothing is set', () => {
    const s = citationSettings(undefined);
    assert.equal(s.enabled, true);
    assert.equal(s.defaultStyle, 'apa');
    assert.deepEqual(s.styles.map((x) => x.key), CITATION_STYLES.map((x) => x.key));
  });
  it('reads citationExport (strings from the environment too)', () => {
    const s = citationSettings({ citationExport: { enabled: 'false', defaultStyle: 'IEEE', styles: 'ieee, apa ;bibtex' } });
    assert.equal(s.enabled, false);
    assert.deepEqual(s.styles.map((x) => x.key), ['ieee', 'apa', 'bibtex']);
    assert.equal(s.defaultStyle, 'ieee');
  });
  it('accepts a YAML list, skips unknown and repeated names', () => {
    const s = citationSettings({ citationExport: { styles: ['mla', 'nonsense', 'mla', 'ris'] } });
    assert.deepEqual(s.styles.map((x) => x.key), ['mla', 'ris']);
  });
  it('a default that is not offered falls back to the first format', () => {
    assert.equal(citationSettings({ citationExport: { styles: 'mla,ris', defaultStyle: 'apa' } }).defaultStyle, 'mla');
    assert.equal(citationSettings({ citationExport: { styles: 'nonsense' } }).styles.length, CITATION_STYLES.length);
  });
  it("the visitor's last choice wins while it is offered", () => {
    const s = citationSettings({ citationExport: { styles: 'apa,mla', defaultStyle: 'mla' } });
    assert.equal(initialStyle(s, 'apa').key, 'apa');
    assert.equal(initialStyle(s, 'ieee').key, 'mla');
    assert.equal(initialStyle(s, null).key, 'mla');
  });
  it('Polish terms for the Polish UI, English otherwise', () => {
    assert.equal(cslLocale('pl'), 'pl-PL');
    assert.equal(cslLocale('pl-PL'), 'pl-PL');
    assert.equal(cslLocale('en'), 'en-US');
    assert.equal(cslLocale('de'), 'en-US');
    assert.equal(cslLocale(undefined), 'en-US');
  });
  it('no button for persons, projects, journals', () => {
    for (const t of [undefined, '', 'Publication', 'Dataset', 'Thesis']) {
      assert.equal(isCitable(t), true, String(t));
    }
    for (const t of ['Person', 'OrgUnit', 'Project', 'Journal', 'JournalVolume', 'JournalIssue']) {
      assert.equal(isCitable(t), false, t);
    }
  });
});

describe('names, dates, identifiers', () => {
  it('"Family, Given" and suffixes', () => {
    assert.deepEqual(parseName('Kowalska, Anna'), { family: 'Kowalska', given: 'Anna' });
    assert.deepEqual(parseName(' Smith , John A. , Jr. '), { family: 'Smith', given: 'John A.', suffix: 'Jr.' });
  });
  it('a name without a comma is kept as written (institutions)', () => {
    assert.deepEqual(parseName('World Health Organization'), { literal: 'World Health Organization' });
    assert.deepEqual(parseName('Kowalski,'), { literal: 'Kowalski' });
  });
  it('dates without time zone shifts', () => {
    assert.deepEqual(parseDate('2023'), { 'date-parts': [[2023]] });
    assert.deepEqual(parseDate('2023-05'), { 'date-parts': [[2023, 5]] });
    assert.deepEqual(parseDate('2023-01-01'), { 'date-parts': [[2023, 1, 1]] });
    assert.deepEqual(parseDate('2023-12-31T23:30:00Z'), { 'date-parts': [[2023, 12, 31]] });
    assert.deepEqual(parseDate('2023-13'), { 'date-parts': [[2023]] });
    assert.deepEqual(parseDate('ca. 1890'), { 'date-parts': [[1890]] });
    assert.deepEqual(parseDate('undated'), { raw: 'undated' });
  });
  it('bare DOIs from links and prefixes', () => {
    assert.equal(normalizeDoi('https://doi.org/10.1234/abc.5'), '10.1234/abc.5');
    assert.equal(normalizeDoi('doi:10.1234/abc'), '10.1234/abc');
    assert.equal(normalizeDoi('https://dx.doi.org/10.1000/a%2Fb'), '10.1000/a/b');
    assert.equal(normalizeDoi('10.1234/abc.'), '10.1234/abc');
    assert.equal(normalizeDoi('https://repository.example.org/handle/1/2'), undefined);
    assert.equal(normalizeDoi(undefined), undefined);
  });
});

describe('item types', () => {
  const t = (o: Record<string, string | string[]>) => cslType(md(o));
  it('from dc.type, any case', () => {
    assert.equal(t({ 'dc.type': 'Article' }), 'article-journal');
    assert.equal(t({ 'dc.type': 'journal article' }), 'article-journal');
    assert.equal(t({ 'dc.type': 'Book' }), 'book');
    assert.equal(t({ 'dc.type': 'Book chapter' }), 'chapter');
    assert.equal(t({ 'dc.type': 'book part' }), 'chapter');
    assert.equal(t({ 'dc.type': 'Thesis' }), 'thesis');
    assert.equal(t({ 'dc.type': 'doctoral thesis' }), 'thesis');
    assert.equal(t({ 'dc.type': 'Technical Report' }), 'report');
    assert.equal(t({ 'dc.type': 'conference paper' }), 'paper-conference');
    assert.equal(t({ 'dc.type': 'Dataset' }), 'dataset');
    assert.equal(t({ 'dc.type': 'Preprint' }), 'article');
    assert.equal(t({ 'dc.type': 'Working Paper' }), 'article');
    assert.equal(t({ 'dc.type': 'Software' }), 'software');
    assert.equal(t({ 'dc.type': 'Map' }), 'map');
    assert.equal(t({ 'dc.type': 'Image' }), 'graphic');
    assert.equal(t({ 'dc.type': 'Video' }), 'motion_picture');
  });
  it('without a known dc.type: from the entity type and what the item has', () => {
    assert.equal(t({ 'dspace.entity.type': 'Dataset' }), 'dataset');
    assert.equal(t({ 'dc.type': 'Something else', 'journal.title': 'J' }), 'article-journal');
    assert.equal(t({ 'oaire.citation.volume': '3' }), 'article-journal');
    assert.equal(t({ 'dspace.entity.type': 'Publication', 'dc.relation.ispartof': 'J' }), 'article-journal');
    assert.equal(t({ 'dc.relation.ispartof': 'A book' }), 'chapter');
    assert.equal(t({ 'dc.publisher': 'P' }), 'book');
    assert.equal(t({ 'dc.identifier.isbn': '978' }), 'book');
    assert.equal(t({}), 'document');
  });
});

describe('metadata → CSL-JSON', () => {
  it('a journal article', () => {
    assert.deepEqual(itemToCsl(ARTICLE, 'u1', 'https://repository.example.org/items/u1'), {
      id: 'u1',
      type: 'article-journal',
      title: 'Ochrona danych osobowych w praktyce',
      author: [{ family: 'Kowalska', given: 'Anna' }, { family: 'Nowak', given: 'Jan' }],
      issued: { 'date-parts': [[2023, 5, 10]] },
      'container-title': 'Przegląd Prawniczy',
      volume: '12',
      issue: '3',
      page: '45-67',
      DOI: '10.1234/pp.2023.003',
      ISSN: '1234-5678',
      URL: 'https://repository.example.org/handle/123456789/42',
      language: 'pl',
    });
  });
  it('an edited book: editors, publisher, ISBN, the item page as URL', () => {
    const csl = itemToCsl(EDITED_BOOK, 'u2', 'https://repository.example.org/items/u2');
    assert.equal(csl.type, 'book');
    assert.equal(csl.author, undefined);
    assert.deepEqual(csl.editor, [{ family: 'Wiśniewski', given: 'Piotr' }, { family: 'Zielińska', given: 'Ewa' }]);
    assert.equal(csl.publisher, 'Wydawnictwo Przykładowe');
    assert.equal(csl.ISBN, '978-83-0000-000-0');
    assert.equal(csl.URL, 'https://repository.example.org/items/u2');
    assert.deepEqual(missingFields(csl), []);
  });
  it('entity virtual metadata (journal, volume, issue, ISSN)', () => {
    const csl = itemToCsl(md({
      'dc.title': 'T',
      'dspace.entity.type': 'Publication',
      'journal.title': 'Journal of Examples',
      'publicationvolume.volumeNumber': '7',
      'publicationissue.issueNumber': '2',
      'creativeworkseries.issn': '9999-0000',
    }), 'u3');
    assert.equal(csl.type, 'article-journal');
    assert.equal(csl['container-title'], 'Journal of Examples');
    assert.equal(csl.volume, '7');
    assert.equal(csl.issue, '2');
    assert.equal(csl.ISSN, '9999-0000');
  });
  it('authors from dc.creator too, without repeats; single page; series with number', () => {
    const csl = itemToCsl(md({
      'dc.contributor.author': ['Kowalska, Anna'],
      'dc.creator': ['Kowalska, Anna', 'Example Institute'],
      'dc.citation.spage': '9',
      'dc.relation.ispartofseries': 'Working papers;14',
    }), 'u4');
    assert.deepEqual(csl.author, [{ family: 'Kowalska', given: 'Anna' }, { literal: 'Example Institute' }]);
    assert.equal(csl.page, '9');
    assert.equal(csl['collection-title'], 'Working papers');
    assert.equal(csl['collection-number'], '14');
  });
  it('a DOI kept in dc.identifier.uri or dc.identifier is found; the handle stays the URL', () => {
    const csl = itemToCsl(md({
      'dc.identifier.uri': ['https://doi.org/10.5555/xyz', 'https://repository.example.org/handle/1/9'],
    }), 'u5');
    assert.equal(csl.DOI, '10.5555/xyz');
    assert.equal(csl.URL, 'https://repository.example.org/handle/1/9');
    assert.equal(itemToCsl(md({ 'dc.identifier': 'doi:10.6666/q' }), 'u6').DOI, '10.6666/q');
  });
  it('a journal article without the journal is a plain article', () => {
    assert.equal(itemToCsl(md({ 'dc.title': 'T', 'dc.type': 'Journal Article' }), 'u8').type, 'article');
  });
  it('subjects, abstract, thesis genre', () => {
    const csl = itemToCsl(md({ 'dc.subject': ['law', 'privacy'], 'dc.description.abstract': 'A.', 'dc.type': 'Master thesis' }), 'u7');
    assert.equal(csl.keyword, 'law, privacy');
    assert.equal(csl.abstract, 'A.');
    assert.equal(csl.type, 'thesis');
    assert.equal(csl.genre, 'Master thesis');
  });
  it('missing title, authors or editors, date', () => {
    assert.deepEqual(missingFields(itemToCsl(md({}), 'x')), ['title', 'author', 'issued']);
    assert.deepEqual(missingFields(itemToCsl(md({ 'dc.title': 'T', 'dc.contributor.editor': 'E, F' }), 'x')), ['issued']);
  });
  it('CSL-JSON file: an array', () => {
    const csl = itemToCsl(ARTICLE, 'u1');
    assert.deepEqual(JSON.parse(cslJson(csl)), [csl]);
  });
});

describe('file names', () => {
  it('the title in ASCII, the style in the name of formatted references', () => {
    assert.equal(citationFilename('Łódź: żółta gęś!', style('apa')), 'Lodz-zolta-ges-apa.txt');
    assert.equal(citationFilename('Title', style('bibtex')), 'Title.bib');
    assert.equal(citationFilename('Title', style('ris')), 'Title.ris');
    assert.equal(citationFilename('Title', style('csl-json')), 'Title.json');
    assert.equal(citationFilename(undefined, style('bibtex')), 'citation.bib');
    assert.equal(citationFilename('???', style('ieee')), 'citation-ieee.txt');
    assert.ok(citationFilename('a '.repeat(100), style('bibtex')).length <= 64);
  });
});

describe('copying', () => {
  class FakeItem {
    constructor(readonly items: Record<string, Blob>) {}
  }
  const refusal = (name: string) => Object.assign(new Error(name), { name });

  it('formatted and plain text together where the browser can', async () => {
    const written: unknown[][] = [];
    const ok = await copyCitation({ clipboard: { write: async (i) => { written.push(i); } }, ClipboardItem: FakeItem }, 'plain', '<i>x</i>');
    assert.equal(ok, true);
    const item = written[0][0] as FakeItem;
    assert.deepEqual(Object.keys(item.items).sort(), ['text/html', 'text/plain']);
    assert.equal(await item.items['text/plain'].text(), 'plain');
  });
  it('plain text when rich copying is refused or there is no HTML', async () => {
    const texts: string[] = [];
    const clipboard = { write: async () => { throw refusal('NotAllowedError'); }, writeText: async (t: string) => { texts.push(t); } };
    assert.equal(await copyCitation({ clipboard, ClipboardItem: FakeItem }, 'a', '<b>a</b>'), true);
    assert.equal(await copyCitation({ clipboard }, 'b'), true);
    assert.deepEqual(texts, ['a', 'b']);
  });
  it('false when the browser refuses or has no clipboard; other errors are bugs', async () => {
    assert.equal(await copyCitation({}, 'a'), false);
    assert.equal(await copyCitation({ clipboard: { writeText: async () => { throw refusal('NotAllowedError'); } } }, 'a'), false);
    await assert.rejects(copyCitation({ clipboard: { writeText: async () => { throw new TypeError('bug'); } } }, 'a'), TypeError);
  });
});

describe('formatting with the bundled styles', () => {
  it('every CSL style file is bundled, and so is the Polish locale', () => {
    for (const s of CITATION_STYLES.filter((x) => x.kind === 'csl')) {
      assert.ok(existsSync(join(HERE, 'assets', 'styles', s.file!)), s.file);
    }
    assert.ok(existsSync(join(HERE, 'assets', 'locales', 'locales-pl-PL.xml')));
  });

  for (const s of CITATION_STYLES) {
    for (const locale of ['en-US', 'pl-PL']) {
      it(`${s.key} (${locale}): article and edited book`, async () => {
        const article = await renderCitation(cjs, itemToCsl(ARTICLE, 'a'), s, locale, read);
        assert.match(article.text, /Ochrona danych osobowych w praktyce/i);
        assert.match(article.text, /Kowalsk/i);
        const book = await renderCitation(cjs, itemToCsl(EDITED_BOOK, 'b'), s, locale, read);
        // BibTeX writes ś as {\' s}
        assert.match(book.text, /Wi(ś|\{\\' ?s\})niewski/i);
        if (s.kind === 'csl') {
          assert.ok(article.html?.includes('csl-entry'), 'HTML for the preview');
          assert.match(article.text, /2023/);
        }
      });
    }
  }

  it('APA: journal details, DOI link; editors in the author position', async () => {
    const a = await renderCitation(cjs, itemToCsl(ARTICLE, 'a'), style('apa'), 'en-US', read);
    assert.equal(a.text, 'Kowalska, A., & Nowak, J. (2023). Ochrona danych osobowych w praktyce. Przegląd Prawniczy, 12(3), 45–67. https://doi.org/10.1234/pp.2023.003');
    assert.match(a.html!, /<i>Przegląd Prawniczy<\/i>/);
    const en = await renderCitation(cjs, itemToCsl(EDITED_BOOK, 'b'), style('apa'), 'en-US', read);
    assert.match(en.text, /^Wiśniewski, P., & Zielińska, E\. \(Eds\.\)\. \(2020\)\. Studia nad prawem\. Wydawnictwo Przykładowe\./);
    const pl = await renderCitation(cjs, itemToCsl(EDITED_BOOK, 'b'), style('apa'), 'pl-PL', read);
    assert.match(pl.text, /\(Red\.\)/);
  });
  it('no abstract in formatted references, but in the files', async () => {
    const csl = itemToCsl({ ...ARTICLE, 'dc.description.abstract': [{ value: 'ABSTRACT TEXT' }] }, 'a');
    for (const key of ['iso690', 'iso690-numeric', 'apa']) {
      assert.doesNotMatch((await renderCitation(cjs, csl, style(key), 'en-US', read)).text, /ABSTRACT TEXT/, key);
    }
    assert.match((await renderCitation(cjs, csl, style('ris'), 'en-US', read)).text, /^AB {2}- ABSTRACT TEXT$/m);
  });
  it('Polish terms with the Polish locale', async () => {
    const mla = await renderCitation(cjs, itemToCsl(ARTICLE, 'a'), style('mla'), 'pl-PL', read);
    assert.match(mla.text, /Kowalska, Anna, i Jan Nowak/);
    assert.match(mla.text, /s\. 45–67/);
    const iso = await renderCitation(cjs, itemToCsl(ARTICLE, 'a'), style('iso690'), 'pl-PL', read);
    assert.match(iso.text, /^KOWALSKA, Anna i NOWAK, Jan, 2023\./);
  });
  it('reference manager files', async () => {
    const bib = await renderCitation(cjs, itemToCsl(ARTICLE, 'a'), style('bibtex'), 'en-US', read);
    assert.match(bib.text, /^@article\{/);
    assert.match(bib.text, /doi = \{10\.1234\/pp\.2023\.003\}/);
    assert.match(bib.text, /volume = \{12\}/);
    const ris = await renderCitation(cjs, itemToCsl(ARTICLE, 'a'), style('ris'), 'en-US', read);
    assert.match(ris.text, /^TY {2}- JOUR$/m);
    assert.match(ris.text, /^AU {2}- Kowalska, Anna$/m);
    assert.match(ris.text, /^ER {2}-/m);
    const book = await renderCitation(cjs, itemToCsl(EDITED_BOOK, 'b'), style('ris'), 'en-US', read);
    assert.match(book.text, /^TY {2}- (BOOK|EDBOOK)$/m);
    assert.match(book.text, /^SN {2}- 978-83-0000-000-0$/m);
  });
});

describe('translations and settings documentation', () => {
  const strings = (lang: string) => JSON5.parse(readFileSync(join(HERE, 'i18n', `${lang}.json5`), 'utf8'));
  it('every style label key is translated in English and Polish', () => {
    for (const lang of ['en', 'pl']) {
      const t = strings(lang);
      for (const s of CITATION_STYLES.filter((x) => x.label.startsWith('iplweb.'))) {
        assert.ok(t[s.label], `${lang}: ${s.label}`);
      }
      for (const m of ['title', 'author', 'issued']) {
        assert.ok(t[`iplweb.citation.missing.${m}`], `${lang}: ${m}`);
      }
    }
    assert.deepEqual(Object.keys(strings('pl')).sort(), Object.keys(strings('en')).sort());
  });
  it('build.js documents every style name', () => {
    const build = readFileSync(join(HERE, 'build.js'), 'utf8');
    const keys = /const KEYS = '([^']+)'/.exec(build)![1].split(', ');
    assert.deepEqual(keys, CITATION_STYLES.map((s) => s.key));
  });
});
