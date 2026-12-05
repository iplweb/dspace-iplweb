// dspace-iplweb news: /news, every item visitors see in the current language,
// pinned first, NEWS_PAGE_SIZE per page (?page=N, plain links, so the pages
// are rendered by the SSR server and followed by search engines).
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
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';
import {
  combineLatest,
  map,
  Observable,
  shareReplay,
  Subscription,
  switchMap,
} from 'rxjs';

import {
  NewsPage,
  paginate,
} from './news.model';
import { NewsService } from './news.service';
import { NewsEntryComponent } from './news-entry.component';
import { NewsHeadService } from './news-head.service';

export const NEWS_PAGE_SIZE = 10;

@Component({
  selector: 'ds-iplweb-news-list',
  templateUrl: './news-list.component.html',
  styleUrls: ['./news-page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AsyncPipe,
    NewsEntryComponent,
    RouterLink,
    TranslateModule,
  ],
})
export class NewsListComponent implements OnInit, OnDestroy {
  page$: Observable<NewsPage & { lang: string, numbers: number[] }>;
  private sub: Subscription;

  constructor(
    private route: ActivatedRoute,
    private newsService: NewsService,
    private head: NewsHeadService,
    private translate: TranslateService,
  ) {
  }

  ngOnInit(): void {
    this.page$ = combineLatest([this.newsService.visible$(), this.route.queryParamMap]).pipe(
      map(([{ items, lang }, params]) => {
        const page = paginate(items, Number(params.get('page') ?? 1), NEWS_PAGE_SIZE);
        return { ...page, lang, numbers: Array.from({ length: page.pages }, (_, i) => i + 1) };
      }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    this.sub = this.head.follow(this.page$.pipe(
      switchMap((page) => this.translate.get(['iplweb.news.title', 'iplweb.news.description', 'iplweb.news.page'], { page: page.page })
        .pipe(map((t: Record<string, string>) => ({
          title: page.page > 1 ? `${t['iplweb.news.title']} (${t['iplweb.news.page']})` : t['iplweb.news.title'],
          description: t['iplweb.news.description'],
          type: 'website' as const,
        })))),
    ));
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    this.head.clear();
  }
}
