// dspace-iplweb share button (docs/share.md): "Share" next to the title of
// item, collection and community pages (it sits in front of the edit menu,
// share/build.js) and of a news item. A self-hosted replacement of upstream's
// AddToAny bar: no third-party script, no tracking.
//
// - navigator.share available (phones, Safari, Chrome/Edge on Windows,
//   ChromeOS, Android): the system share sheet with the title and the
//   persistent address of the object.
// - otherwise (desktop Firefox, Chrome on Linux, or the sheet refused): a
//   small menu, "Copy link" (Clipboard API; if that is not possible the
//   address is shown selected, to be copied by hand) and "Send by e-mail"
//   (mailto:).
//
// Without inputs it shares the DSpace object of the current route (data.dso)
// and falls back to the page address. shareButton.enabled: false hides it.
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  Input,
  signal,
  ViewChild,
} from '@angular/core';
import {
  ActivatedRoute,
  ActivatedRouteSnapshot,
} from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { DSONameService } from '@dspace/core/breadcrumbs/dso-name.service';
import { NotificationsService } from '@dspace/core/notification-system/notifications.service';
import { DSpaceObject } from '@dspace/core/shared/dspace-object.model';
import {
  NgbDropdown,
  NgbDropdownAnchor,
  NgbDropdownItem,
  NgbDropdownMenu,
} from '@ng-bootstrap/ng-bootstrap';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';

import {
  canShareNatively,
  copyToClipboard,
  mailtoHref,
  ShareData,
  ShareNavigator,
  shareNatively,
  shareTarget,
} from './share.model';

let nextId = 0;

@Component({
  selector: 'ds-iplweb-share-button',
  templateUrl: './share-button.component.html',
  styleUrls: ['./share-button.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgbDropdown,
    NgbDropdownAnchor,
    NgbDropdownItem,
    NgbDropdownMenu,
    TranslateModule,
  ],
})
export class ShareButtonComponent {
  /** Title to share (default: the name of the route's DSpace object, else the page title). */
  @Input() shareTitle?: string;
  /** Address to share (default: the object's persistent address, else the page address). */
  @Input() shareUrl?: string;

  @ViewChild(NgbDropdown) dropdown?: NgbDropdown;
  @ViewChild('toggle') toggle?: ElementRef<HTMLButtonElement>;
  @ViewChild('urlField') urlField?: ElementRef<HTMLInputElement>;

  readonly id = `iplweb-share-${nextId++}`;
  readonly enabled: boolean;
  /** the menu's data (set when it opens) */
  readonly data = signal<ShareData | null>(null);
  /** copying failed: the address is shown to be copied by hand */
  readonly manual = signal(false);
  /** text of the component's own live region */
  readonly status = signal('');

  private readonly document = inject(DOCUMENT);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly nameService = inject(DSONameService);
  private readonly notifications = inject(NotificationsService);
  private readonly translate = inject(TranslateService);

  constructor() {
    const config = inject(APP_CONFIG, { optional: true }) as AppConfig & { shareButton?: { enabled?: boolean } };
    this.enabled = config?.shareButton?.enabled !== false;
  }

  get mailto(): string {
    const data = this.data();
    return data ? mailtoHref(data) : 'mailto:';
  }

  async onClick(): Promise<void> {
    if (this.dropdown?.isOpen()) {
      this.dropdown.close();
      return;
    }
    const data = this.target();
    const nav = this.navigator();
    if (canShareNatively(nav, data)) {
      const result = await shareNatively(nav!, data);
      if (result !== 'fallback') {
        return;
      }
    }
    this.data.set(data);
    this.manual.set(false);
    this.status.set('');
    this.dropdown?.open();
  }

  async copy(): Promise<void> {
    const data = this.data();
    if (!data) {
      return;
    }
    if (await copyToClipboard(this.navigator(), data.url)) {
      this.dropdown?.close();
      this.toggle?.nativeElement.focus();
      this.notifications.success(this.translate.instant('iplweb.share.copied'), undefined, { timeOut: 3000 });
      return;
    }
    this.manual.set(true);
    this.status.set(this.translate.instant('iplweb.share.copy-manually'));
    // after the field is rendered
    setTimeout(() => {
      const field = this.urlField?.nativeElement;
      field?.focus();
      field?.select();
    });
  }

  onOpenChange(open: boolean): void {
    if (!open) {
      this.manual.set(false);
      this.status.set('');
    }
  }

  private navigator(): ShareNavigator | undefined {
    return this.document.defaultView?.navigator as ShareNavigator | undefined;
  }

  private target(): ShareData {
    const location = this.document.defaultView?.location.href ?? '';
    if (this.shareUrl) {
      return { title: this.shareTitle ?? this.document.title, url: this.shareUrl };
    }
    const dso = this.routeDso();
    const title = this.shareTitle ?? (dso ? this.nameService.getName(dso) : '') ?? '';
    return shareTarget(title || this.document.title, location, dso
      ? { uris: dso.allMetadataValues('dc.identifier.uri'), handle: (dso as DSpaceObject & { handle?: string }).handle }
      : undefined);
  }

  /** The DSpace object resolved for this route or a parent route (data.dso, a RemoteData). */
  private routeDso(): DSpaceObject | undefined {
    const path: ActivatedRouteSnapshot[] = this.route?.snapshot?.pathFromRoot ?? [];
    for (let i = path.length - 1; i >= 0; i--) {
      const payload = path[i].data?.dso?.payload;
      if (payload && typeof payload.allMetadataValues === 'function') {
        return payload as DSpaceObject;
      }
    }
    return undefined;
  }
}
