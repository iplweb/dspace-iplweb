// dspace-iplweb news: <title>, description and OpenGraph tags of the news
// pages, rendered by the SSR server too (search engines, link previews).
//
// HeadTagService (upstream) clears the tags it added when a navigation ends,
// which may happen after the page set its own: the tags are therefore set
// again after every NavigationEnd while the page is shown. The page removes
// them when it is left (clear()).
import {
  Inject,
  Injectable,
} from '@angular/core';
import {
  Meta,
  Title,
} from '@angular/platform-browser';
import {
  NavigationEnd,
  Router,
} from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { TranslateService } from '@ngx-translate/core';
import {
  combineLatest,
  filter,
  map,
  Observable,
  startWith,
  Subscription,
  switchMap,
  take,
} from 'rxjs';

export interface NewsHead {
  title: string;
  description: string;
  /** 'website' (archive) or 'article' (one item) */
  type: 'website' | 'article';
  /** ISO date of an article */
  published?: string;
  /** absolute http(s) URL of an image */
  image?: string;
}

const PROPERTIES = ['og:title', 'og:description', 'og:type', 'og:url', 'og:site_name', 'og:image',
  'article:published_time'];

@Injectable({ providedIn: 'root' })
export class NewsHeadService {
  constructor(
    private title: Title,
    private meta: Meta,
    private router: Router,
    private translate: TranslateService,
    @Inject(APP_CONFIG) private appConfig: AppConfig,
  ) {
  }

  /** Keeps the tags of the page in place until the subscription ends. */
  follow(head$: Observable<NewsHead>): Subscription {
    const navigations$ = this.router.events.pipe(filter((e) => e instanceof NavigationEnd), startWith(null));
    return combineLatest([head$, navigations$]).pipe(
      switchMap(([head]) => this.translate.get('repository.title.prefix').pipe(
        take(1),
        map((prefix: string) => ({ head, prefix: prefix === 'repository.title.prefix' ? '' : prefix ?? '' })),
      )),
    ).subscribe(({ head, prefix }) => this.apply(head, prefix));
  }

  private apply(head: NewsHead, prefix: string) {
    this.title.setTitle(prefix + head.title);
    // the site name is the title prefix without its separator ("Repository :: ")
    const site = prefix.replace(/[\s:|\-\u2013\u2014]+$/, '').trim();
    const url = (this.appConfig.ui?.baseUrl ?? '').replace(/\/$/, '') + this.router.url.split('#')[0];
    this.meta.updateTag({ name: 'description', content: head.description });
    this.meta.updateTag({ property: 'og:title', content: head.title });
    this.meta.updateTag({ property: 'og:description', content: head.description });
    this.meta.updateTag({ property: 'og:type', content: head.type });
    this.meta.updateTag({ property: 'og:url', content: url });
    if (site) {
      this.meta.updateTag({ property: 'og:site_name', content: site });
    } else {
      this.meta.removeTag('property="og:site_name"');
    }
    if (head.image) {
      this.meta.updateTag({ property: 'og:image', content: head.image });
    } else {
      this.meta.removeTag('property="og:image"');
    }
    if (head.published) {
      this.meta.updateTag({ property: 'article:published_time', content: head.published });
    } else {
      this.meta.removeTag('property="article:published_time"');
    }
  }

  /** Removes the tags set by apply() (the next page sets its own title). */
  clear() {
    this.meta.removeTag('name="description"');
    for (const property of PROPERTIES) {
      this.meta.removeTag(`property="${property}"`);
    }
  }
}
