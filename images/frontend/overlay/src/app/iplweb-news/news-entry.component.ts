// dspace-iplweb news: one item in a list (home page block, /news archive):
// date, title linking to /news/<slug>, excerpt and "Read more".
import {
  ChangeDetectionStrategy,
  Component,
  Input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';

import {
  excerpt,
  formatNewsDate,
  NewsItem,
} from './news.model';

@Component({
  selector: 'ds-iplweb-news-entry',
  templateUrl: './news-entry.component.html',
  styleUrls: ['./news-entry.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslateModule,
  ],
})
export class NewsEntryComponent {
  @Input({ required: true }) item: NewsItem;
  /** UI language (date format) */
  @Input() lang = 'en';
  /** heading level of the title: 3 in the home block (under its h2), 2 on /news (under the h1) */
  @Input() level: 2 | 3 = 3;

  get date(): string {
    return formatNewsDate(this.item.date, this.lang);
  }

  get excerpt(): string {
    return excerpt(this.item.html);
  }
}
