// dspace-iplweb citation export (docs/citation.md): formatting with
// citation-js. Without Angular and without importing citation-js itself: the
// caller hands in the loaded library (the dialog imports it lazily in the
// browser, the unit tests from node_modules) and a reader of the bundled CSL
// files (fetch from assets/iplweb-citation/ in the browser, the file system
// in the tests).
import {
  CitationStyle,
  CslItem,
  cslJson,
} from './citation.model';

/** The parts of citation-js used here (@citation-js/core with plugin-csl, -bibtex and -ris loaded). */
export interface CitationJs {
  Cite: new (data: unknown) => { format: (format: string, options?: Record<string, unknown>) => string };
  plugins: {
    config: {
      get: (plugin: string) => {
        styles: { add: (name: string, xml: string) => void; has: (name: string) => boolean };
        locales: { add: (name: string, xml: string) => void; has: (name: string) => boolean };
      };
    };
  };
}

/** Reads a bundled file, relative to assets/iplweb-citation/ ("styles/apa.csl", "locales/locales-pl-PL.xml"). */
export type AssetReader = (path: string) => Promise<string>;

export interface RenderedCitation {
  /** Plain text: preview of the files, clipboard text, downloaded file. */
  text: string;
  /** Formatted reference (italics) for the preview and rich copy; CSL styles only. */
  html?: string;
}

/** Locales citation-js has built in; others come from locales/locales-<name>.xml. */
const BUILT_IN_LOCALES = new Set(['en-US']);

/** Template names: ours carry a prefix, so a bundled style never replaces one of citation-js's own. */
export const templateName = (style: CitationStyle) => `iplweb-${style.key}`;

async function ensureStyle(cjs: CitationJs, style: CitationStyle, read: AssetReader): Promise<string> {
  const config = cjs.plugins.config.get('@csl');
  const name = templateName(style);
  if (!config.styles.has(name)) {
    config.styles.add(name, await read(`styles/${style.file}`));
  }
  return name;
}

async function ensureLocale(cjs: CitationJs, locale: string, read: AssetReader): Promise<void> {
  const config = cjs.plugins.config.get('@csl');
  if (!BUILT_IN_LOCALES.has(locale) && !config.locales.has(locale)) {
    config.locales.add(locale, await read(`locales/locales-${locale}.xml`));
  }
}

/** One item in one format. locale: CSL locale of the terms ("pl-PL", "en-US"). */
export async function renderCitation(
  cjs: CitationJs,
  csl: CslItem,
  style: CitationStyle,
  locale: string,
  read: AssetReader,
): Promise<RenderedCitation> {
  switch (style.kind) {
    case 'csl-json':
      return { text: cslJson(csl) };
    case 'bibtex':
      return { text: new cjs.Cite(csl).format('bibtex', { format: 'text' }).trim() + '\n' };
    case 'ris':
      return { text: new cjs.Cite(csl).format('ris', { format: 'text' }).trim() + '\n' };
    case 'csl': {
      const [template] = await Promise.all([ensureStyle(cjs, style, read), ensureLocale(cjs, locale, read)]);
      // the abstract and keywords belong in the files, not in a reference
      // (ISO 690 styles would print the whole abstract)
      const { abstract, keyword, ...reference } = csl;
      const cite = new cjs.Cite(reference);
      const options = { template, lang: locale };
      return {
        text: cite.format('bibliography', { ...options, format: 'text' }).trim(),
        html: cite.format('bibliography', { ...options, format: 'html' }).trim(),
      };
    }
  }
}
