// dspace-iplweb news: reads the items from the Site object (already loaded on
// every page for the footer and the home texts, so no extra request) and
// saves them for the administrator page.
//
// Items visitors may see are in dspace.cms.news, hidden ones in
// dspace.cms.news-hidden, which the REST API returns to site administrators
// only (metadata.hide); hiding or showing an item moves it between the two
// in one PATCH. An item still marked hidden in the public field (stored
// before 0.5.4 and not yet moved by the backend's start) moves at the next
// save.
//
// Saving reloads the Site first and changes only the item being saved, so two
// administrators editing different items do not overwrite each other; values
// that are not valid items are written back untouched, each to its own field.
import { Injectable } from '@angular/core';
import { SiteDataService } from '@dspace/core/data/site-data.service';
import { LocaleService } from '@dspace/core/locale/locale.service';
import { getFirstCompletedRemoteData } from '@dspace/core/shared/operators';
import { Site } from '@dspace/core/shared/site.model';
import { TranslateService } from '@ngx-translate/core';
import { Operation } from 'fast-json-patch';
import {
  combineLatest,
  distinctUntilChanged,
  map,
  merge,
  Observable,
  of,
  shareReplay,
  switchMap,
  take,
  throwError,
} from 'rxjs';

import {
  NEWS_FIELD,
  NEWS_HIDDEN_FIELD,
  NEWS_LIMITS,
  newsFieldValues,
  NewsItem,
  newsPatch,
  ParsedNews,
  parseSiteNews,
  storedSize,
  validateNewsItem,
  visibleNews,
} from './news.model';

/** Error of a save, with a translation key (iplweb.news.error.*) for the message. */
export class NewsSaveError extends Error {
  constructor(public readonly key: string) {
    super(key);
  }
}

@Injectable({ providedIn: 'root' })
export class NewsService {
  constructor(
    private siteService: SiteDataService,
    private localeService: LocaleService,
    private translate: TranslateService,
  ) {
  }

  /** The current UI language, following language switches. */
  language$(): Observable<string> {
    return merge(
      this.localeService.getCurrentLanguageCode().pipe(take(1)),
      this.translate.onLangChange.pipe(map((e) => e.lang)),
    ).pipe(distinctUntilChanged());
  }

  /** All items of the Site object as the user gets it (cached): hidden ones only for administrators. */
  all$(): Observable<NewsItem[]> {
    return this.siteService.find().pipe(map((site) => this.parse(site).items));
  }

  /** Items visitors see in the current language: not hidden, pinned first, newest first. */
  visible$(): Observable<{ items: NewsItem[], lang: string }> {
    return combineLatest([this.all$(), this.language$()]).pipe(
      map(([items, lang]) => ({ items: visibleNews(items, lang), lang })),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
  }

  /** A fresh copy of the Site object (all languages, not from the cache), for the editor. */
  freshSite$(): Observable<Site> {
    return this.siteService.find().pipe(
      take(1),
      switchMap((site) => this.siteService.findByHref(`${site.self}?projection=allLanguages`, false, true)),
      getFirstCompletedRemoteData(),
      switchMap((rd) => rd?.hasSucceeded ? of(rd.payload) : throwError(() => new NewsSaveError('load'))),
    );
  }

  parse(site: Site): ParsedNews {
    return parseSiteNews(site?.allMetadataValues(NEWS_FIELD) ?? [], site?.allMetadataValues(NEWS_HIDDEN_FIELD) ?? []);
  }

  /** Adds or replaces one item (by id). */
  save(item: NewsItem): Observable<ParsedNews> {
    return this.update((news) => {
      const others = news.items.filter((i) => i.id !== item.id);
      const errors = validateNewsItem(item, others);
      if (errors.length) {
        throw new NewsSaveError(errors[0]);
      }
      const exists = news.items.some((i) => i.id === item.id);
      if (!exists && news.items.length >= NEWS_LIMITS.items) {
        throw new NewsSaveError('too-many');
      }
      return exists ? news.items.map((i) => (i.id === item.id ? item : i)) : [...news.items, item];
    });
  }

  /** Changes flags of one item (pin, hide). */
  setFlags(id: string, flags: Partial<Pick<NewsItem, 'pinned' | 'hidden'>>): Observable<ParsedNews> {
    return this.update((news) => news.items.map((i) => (i.id === id ? { ...i, ...flags } : i)));
  }

  remove(id: string): Observable<ParsedNews> {
    return this.update((news) => news.items.filter((i) => i.id !== id));
  }

  /**
   * Reloads the Site, applies a change to its items and writes both fields
   * (remove + add, like the Site texts editor; hidden items to the hidden
   * field). Emits the saved state.
   */
  private update(change: (news: ParsedNews) => NewsItem[]): Observable<ParsedNews> {
    return this.freshSite$().pipe(
      switchMap((site) => {
        const news = this.parse(site);
        const items = change(news);
        if (storedSize(items, news.invalid, news.invalidHidden) > NEWS_LIMITS.total) {
          return throwError(() => new NewsSaveError('total-too-big'));
        }
        const saved: ParsedNews = { items, invalid: news.invalid, invalidHidden: news.invalidHidden };
        const operations = newsPatch(newsFieldValues(items, news), {
          visible: site.hasMetadata(NEWS_FIELD),
          hidden: site.hasMetadata(NEWS_HIDDEN_FIELD),
        }) as Operation[];
        if (operations.length === 0) {
          return of(saved);
        }
        return this.siteService.patch(site, operations).pipe(
          getFirstCompletedRemoteData(),
          switchMap((rd) => {
            this.siteService.setStale();
            return rd.hasSucceeded ? of(saved) : throwError(() => new NewsSaveError('save'));
          }),
        );
      }),
    );
  }
}
