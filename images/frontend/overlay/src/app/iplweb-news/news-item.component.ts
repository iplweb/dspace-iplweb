// dspace-iplweb news: /news/<slug>, one item. Its language does not matter
// here (a shared link works in every UI language); hidden items are shown to
// administrators only (with a notice), to others as "not found" (HTTP 404
// from the SSR server). Visitors' Site object has no hidden items at all
// (dspace.cms.news-hidden is for administrators only); an administrator whose
// cached Site was read before logging in gets a fresh copy.
import { AsyncPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
} from '@angular/core';
import {
  ActivatedRoute,
  RouterLink,
} from '@angular/router';
import { AuthorizationDataService } from '@dspace/core/data/feature-authorization/authorization-data.service';
import { FeatureID } from '@dspace/core/data/feature-authorization/feature-id';
import { ServerResponseService } from '@dspace/core/services/server-response.service';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';
import {
  catchError,
  combineLatest,
  filter,
  map,
  Observable,
  of,
  shareReplay,
  startWith,
  Subscription,
  switchMap,
  tap,
} from 'rxjs';

import { ShareButtonComponent } from '../iplweb-share/share-button.component';
import {
  excerpt,
  formatNewsDate,
  isSafeUrl,
  NewsItem,
  sanitizeNewsHtml,
} from './news.model';
import { NewsService } from './news.service';
import { NewsHeadService } from './news-head.service';

interface ItemView {
  item: NewsItem;
  html: string;
  date: string;
}

@Component({
  selector: 'ds-iplweb-news-item',
  templateUrl: './news-item.component.html',
  styleUrls: ['./news-page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AsyncPipe,
    RouterLink,
    ShareButtonComponent,
    TranslateModule,
  ],
})
export class NewsItemComponent implements OnInit, OnDestroy {
  /** undefined while loading, null when there is no such item */
  view$: Observable<ItemView | null | undefined>;
  private sub: Subscription;

  constructor(
    private route: ActivatedRoute,
    private newsService: NewsService,
    private head: NewsHeadService,
    private translate: TranslateService,
    private authorizationService: AuthorizationDataService,
    private serverResponse: ServerResponseService,
  ) {
  }

  ngOnInit(): void {
    const slug$ = this.route.paramMap.pipe(map((params) => params.get('slug') ?? ''));
    this.view$ = combineLatest([slug$, this.newsService.all$(), this.newsService.language$()]).pipe(
      switchMap(([slug, items, lang]) => {
        const toView = (item: NewsItem): ItemView => ({
          item, html: sanitizeNewsHtml(item.html), date: formatNewsDate(item.date, lang),
        });
        const found = items.find((i) => i.slug === slug);
        if (found && !found.hidden) {
          return of(toView(found));
        }
        return this.authorizationService.isAuthorized(FeatureID.AdministratorOf).pipe(
          switchMap((admin) => {
            if (!admin) {
              return of(null);
            }
            if (found) {
              return of(toView(found));
            }
            // a hidden item is only in a Site object read as an administrator
            return this.newsService.freshSite$().pipe(
              map((site) => {
                const item = this.newsService.parse(site).items.find((i) => i.slug === slug);
                return item ? toView(item) : null;
              }),
              catchError((e: unknown) => {
                console.error('Cannot load the news', e);
                return of(null);
              }),
            );
          }),
        );
      }),
      tap((view) => {
        if (view === null) {
          this.serverResponse.setNotFound();
        }
      }),
      startWith(undefined),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    this.sub = this.head.follow(this.view$.pipe(
      filter((view) => view !== undefined),
      switchMap((view) => view
        ? of({
          title: view.item.title,
          description: excerpt(view.item.html, 200) || view.item.title,
          type: 'article' as const,
          published: view.item.date,
          image: firstImage(view.html),
        })
        : this.translate.get('iplweb.news.not-found').pipe(map((title: string) => ({
          title, description: title, type: 'website' as const,
        })))),
    ));
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    this.head.clear();
  }
}

/** The first image of sanitised HTML with an absolute http(s) address (og:image). */
function firstImage(html: string): string | undefined {
  const src = /<img\b[^>]*\bsrc="([^"]+)"/i.exec(html)?.[1]?.replace(/&amp;/g, '&');
  return src && /^https?:\/\//i.test(src) && isSafeUrl(src, 'image') ? src : undefined;
}
