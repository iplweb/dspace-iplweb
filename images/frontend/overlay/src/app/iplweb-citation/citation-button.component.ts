// dspace-iplweb citation export (docs/citation.md): "Cite" next to the title
// of an item page (simple page of every publication-like item type and the
// full page; citation/build.js puts it in front of the edit menu, which
// share/build.js extends with "Share"). Opens the export dialog, which with
// citation-js is loaded only on the first click. citationExport.enabled:
// false hides it; entities that are not publications (persons, projects,
// journals...) have no button.
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  Input,
  signal,
} from '@angular/core';
import { APP_CONFIG } from '@dspace/config/app-config.interface';
import { NotificationsService } from '@dspace/core/notification-system/notifications.service';
import { Item } from '@dspace/core/shared/item.model';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';

import {
  CitationSettings,
  citationSettings,
  isCitable,
} from './citation.model';

@Component({
  selector: 'ds-iplweb-citation-button',
  templateUrl: './citation-button.component.html',
  styleUrls: ['./citation-button.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslateModule,
  ],
})
export class CitationButtonComponent {
  /** The item to cite. */
  @Input() item?: Item;

  readonly settings: CitationSettings = citationSettings(inject(APP_CONFIG, { optional: true }));
  /** the dialog code is being loaded */
  readonly loading = signal(false);

  private readonly modal = inject(NgbModal);
  private readonly notifications = inject(NotificationsService);
  private readonly translate = inject(TranslateService);

  get visible(): boolean {
    return this.settings.enabled && !!this.item && isCitable(this.item.firstMetadataValue('dspace.entity.type'));
  }

  async open(): Promise<void> {
    if (!this.item || this.loading()) {
      return;
    }
    this.loading.set(true);
    let component;
    try {
      // a chunk of its own: item pages do not carry the dialog until someone cites
      ({ CitationDialogComponent: component } = await import('./citation-dialog.component'));
    } catch (error) {
      // the chunk could not be loaded (network, a new version deployed meanwhile)
      console.error('Cannot load the citation export dialog', error);
      this.notifications.error(this.translate.instant('iplweb.citation.error.load'));
      return;
    } finally {
      this.loading.set(false);
    }
    const ref = this.modal.open(component, {
      ariaLabelledBy: 'iplweb-citation-title',
      modalDialogClass: 'iplweb-citation-dialog',
      scrollable: true,
      size: 'lg',
    });
    ref.componentInstance.item = this.item;
    ref.componentInstance.settings = this.settings;
  }
}
