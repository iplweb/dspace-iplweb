// dspace-iplweb quick search: the magnifier in the header. Replaces upstream's
// ds-search-navbar (an input that slid out to the left, off screen in the side,
// bottom and centered header layouts): images/frontend/quick-search/build.js
// makes the themed ds-search-navbar render this component in every theme.
//
// It opens the quick search dialog (or, with search.quickSearch.enabled off,
// the search page) and binds the "/" shortcut once the page runs in a browser.
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnInit,
} from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';

import { QuickSearchService } from './quick-search.service';

@Component({
  selector: 'ds-iplweb-quick-search-trigger',
  template: `
    <button type="button" class="iplweb-qs-trigger btn btn-link" (click)="open()"
      [attr.aria-label]="'iplweb.quick-search.open' | translate"
      [title]="(enabled ? 'iplweb.quick-search.open.hint' : 'iplweb.quick-search.open') | translate"
      [attr.aria-haspopup]="enabled ? 'dialog' : null"
      data-test="header-search-icon">
      <i class="fas fa-search fa-lg fa-fw" aria-hidden="true"></i>
    </button>
  `,
  styles: [`
    :host { display: inline-block; }
    .iplweb-qs-trigger {
      color: var(--ds-header-icon-color);
      border: 0;
      padding: 0.25rem 0.375rem;
      line-height: 1;
    }
    .iplweb-qs-trigger:hover, .iplweb-qs-trigger:focus-visible { color: var(--ds-header-icon-color-hover); }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule],
})
export class IplwebQuickSearchTriggerComponent implements OnInit {
  private readonly quickSearch = inject(QuickSearchService);
  readonly enabled = this.quickSearch.settings.enabled;

  ngOnInit(): void {
    this.quickSearch.bindShortcut();
  }

  open(): void {
    this.quickSearch.open();
  }
}
