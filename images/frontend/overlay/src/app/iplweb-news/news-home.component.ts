// dspace-iplweb news: the "News" block of the home page (added to the upstream
// home page template at build time, images/frontend/news/build.js): the
// latest homePage.news.pageSize items visitors see in the current language,
// pinned first. Nothing at all is rendered when there are none, or when the
// setting is 0.
import { AsyncPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Inject,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { TranslateModule } from '@ngx-translate/core';
import {
  map,
  Observable,
  of,
} from 'rxjs';

import { NewsItem } from './news.model';
import { NewsService } from './news.service';
import { NewsEntryComponent } from './news-entry.component';

/** Default number of items on the home page (homePage.news.pageSize). */
export const DEFAULT_HOME_NEWS = 5;

/** The home page setting: a whole number from 0 (block hidden) up; anything else → the default. */
export function homeNewsCount(config: AppConfig): number {
  const n = Number((config?.homePage as { news?: { pageSize?: unknown } })?.news?.pageSize ?? DEFAULT_HOME_NEWS);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, 50) : DEFAULT_HOME_NEWS;
}

@Component({
  selector: 'ds-iplweb-news-home',
  templateUrl: './news-home.component.html',
  styleUrls: ['./news-home.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AsyncPipe,
    NewsEntryComponent,
    RouterLink,
    TranslateModule,
  ],
})
export class NewsHomeComponent {
  readonly news$: Observable<{ items: NewsItem[], lang: string, more: boolean }>;

  constructor(
    @Inject(APP_CONFIG) appConfig: AppConfig,
    newsService: NewsService,
  ) {
    const count = homeNewsCount(appConfig);
    this.news$ = count === 0 ? of({ items: [], lang: '', more: false }) : newsService.visible$().pipe(
      map(({ items, lang }) => ({ items: items.slice(0, count), lang, more: items.length > count })),
    );
  }
}
