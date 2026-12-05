// dspace-iplweb: picks the value of a Site metadata field ("Edit CMS
// metadata", one value per language) for the current UI language: the value
// in that language, else one without a language, else the one in the
// fallback (default) UI language, else the English one.
import { MetadatumViewModel } from '@dspace/core/shared/metadata.models';
import { isNotEmpty } from '@dspace/shared/utils/empty.util';

export function siteTextFor(metadata: MetadatumViewModel[] | undefined, key: string,
                            langCode: string, fallbackLangCode: string): string {
  const values = (metadata ?? []).filter((md) => md.key === key && isNotEmpty(md.value));
  const inLanguage = (lang: string) => values.find((md) => md.language === lang);
  const chosen = inLanguage(langCode)
    || values.find((md) => !md.language)
    || inLanguage(fallbackLangCode)
    || inLanguage('en');
  return chosen?.value || '';
}
