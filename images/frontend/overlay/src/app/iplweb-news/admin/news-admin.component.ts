// dspace-iplweb news: administrator page /admin/news (menu "News"): the list
// of items (add, edit, pin, hide, delete) and the editor (title, date,
// language, address, flags, body in the visual HTML editor shared with "Site
// texts"). Every change is saved at once through NewsService (PATCH of the
// Site object, as the Site texts editor does). The route is under /admin,
// which upstream guards with siteAdministratorGuard; the backend accepts the
// PATCH from administrators only.
import {
  ChangeDetectorRef,
  Component,
  OnInit,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { NotificationsService } from '@dspace/core/notification-system/notifications.service';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';
import { Observable } from 'rxjs';

import { environment } from '../../../environments/environment';
import { HtmlEditorComponent } from '../../shared/iplweb-html-editor/html-editor.component';
import {
  formatNewsDate,
  newId,
  NEWS_LIMITS,
  NewsItem,
  ParsedNews,
  slugify,
  sortNews,
  storedSize,
  uniqueSlug,
  validateNewsItem,
} from '../news.model';
import {
  NewsSaveError,
  NewsService,
} from '../news.service';

@Component({
  selector: 'ds-iplweb-news-admin',
  templateUrl: './news-admin.component.html',
  styleUrls: ['./news-admin.component.scss'],
  imports: [
    FormsModule,
    HtmlEditorComponent,
    RouterLink,
    TranslateModule,
  ],
})
export class NewsAdminComponent implements OnInit {
  readonly limits = NEWS_LIMITS;
  /** UI languages, configuration order */
  languages: { code: string, label: string }[] = [];
  news: ParsedNews | null = null;
  loadError = false;
  /** item being edited (a copy), null = the list */
  editing: NewsItem | null = null;
  isNew = false;
  /** the address follows the title until it is edited by hand */
  slugTouched = false;
  errors: string[] = [];
  busy = false;

  constructor(
    private newsService: NewsService,
    private notifications: NotificationsService,
    private translate: TranslateService,
    private cdr: ChangeDetectorRef,
  ) {
  }

  ngOnInit(): void {
    this.languages = environment.languages.filter((l) => l.active).map((l) => ({ code: l.code, label: l.label }));
    this.load();
  }

  get items(): NewsItem[] {
    return sortNews(this.news?.items ?? []);
  }

  get usedPercent(): number {
    return this.news ? Math.min(100, Math.round(storedSize(this.news.items, this.news.invalid, this.news.invalidHidden) * 100 / NEWS_LIMITS.total)) : 0;
  }

  languageLabel(code: string): string {
    return code ? (this.languages.find((l) => l.code === code)?.label ?? code) : this.translate.instant('iplweb.news.admin.all-languages');
  }

  date(item: NewsItem): string {
    return formatNewsDate(item.date, this.translate.getCurrentLang() || 'en');
  }

  load() {
    this.loadError = false;
    this.newsService.freshSite$().subscribe({
      next: (site) => {
        this.news = this.newsService.parse(site);
        this.cdr.markForCheck();
      },
      error: (e: unknown) => {
        console.error('Cannot load the news', e);
        this.loadError = true;
        this.cdr.markForCheck();
      },
    });
  }

  add() {
    const today = new Date();
    const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    this.editing = { id: newId(), title: '', date: iso, html: '', lang: '', pinned: false, hidden: false, slug: '' };
    this.isNew = true;
    this.slugTouched = false;
    this.errors = [];
  }

  edit(item: NewsItem) {
    this.editing = { ...item };
    this.isNew = false;
    this.slugTouched = true;
    this.errors = [];
  }

  cancel() {
    this.editing = null;
    this.errors = [];
  }

  onTitleChange(title: string) {
    this.editing.title = title;
    if (!this.slugTouched) {
      this.editing.slug = this.freeSlug(title);
    }
  }

  onSlugChange(slug: string) {
    this.slugTouched = true;
    this.editing.slug = slug;
  }

  /** A free address from the title (the editor's "generate" button and new items). */
  freeSlug(title: string): string {
    if (!slugify(title)) {
      return '';
    }
    return uniqueSlug(title, (this.news?.items ?? []).filter((i) => i.id !== this.editing?.id).map((i) => i.slug));
  }

  regenerateSlug() {
    this.editing.slug = this.freeSlug(this.editing.title);
    this.slugTouched = false;
  }

  save() {
    const item = { ...this.editing, title: this.editing.title.trim(), slug: this.editing.slug.trim() };
    this.errors = validateNewsItem(item, (this.news?.items ?? []).filter((i) => i.id !== item.id));
    if (this.errors.length) {
      return;
    }
    this.run(this.newsService.save(item), 'iplweb.news.admin.saved', () => this.cancel());
  }

  togglePinned(item: NewsItem) {
    this.run(this.newsService.setFlags(item.id, { pinned: !item.pinned }),
      item.pinned ? 'iplweb.news.admin.unpinned' : 'iplweb.news.admin.pinned');
  }

  toggleHidden(item: NewsItem) {
    this.run(this.newsService.setFlags(item.id, { hidden: !item.hidden }),
      item.hidden ? 'iplweb.news.admin.shown' : 'iplweb.news.admin.hidden');
  }

  remove(item: NewsItem) {
    if (!window.confirm(this.translate.instant('iplweb.news.admin.confirm-delete', { title: item.title }))) {
      return;
    }
    this.run(this.newsService.remove(item.id), 'iplweb.news.admin.deleted');
  }

  private run(action: Observable<ParsedNews>, successKey: string, after?: () => void) {
    this.busy = true;
    action.subscribe({
      next: (news) => {
        this.busy = false;
        this.news = news;
        this.notifications.success(this.translate.instant(successKey));
        after?.();
        this.cdr.markForCheck();
      },
      error: (e: unknown) => {
        this.busy = false;
        if (e instanceof NewsSaveError) {
          this.notifications.error(this.translate.instant(`iplweb.news.error.${e.key}`));
        } else {
          console.error('Saving the news failed', e);
          this.notifications.error(this.translate.instant('iplweb.news.error.save'));
        }
        this.load();
      },
    });
  }
}
