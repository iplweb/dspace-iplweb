// dspace-iplweb "Follow" button (docs/follow.md): next to the title of
// community and collection pages (follow/build.js puts it in front of the edit
// menu). A menu with
//   - e-mail notifications: DSpace's own subscriptions (upstream's
//     subscription dialog; daily, weekly or monthly e-mails sent by the
//     Cronicle jobs dspace_subscription_*). Not logged in: a hint and "Log in",
//     which comes back to this page.
//   - the RSS feed of the community or collection: copy its address (or, when
//     copying is not possible, the address shown selected).
//
// The component also puts the feed's <link rel="alternate"> tags into the page
// head (also during server-side rendering, for feed readers that do not run
// JavaScript), whether or not the button and the RSS icon are shown: they only
// depend on the OpenSearch service (websvc.opensearch.enable).
import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  ElementRef,
  inject,
  Input,
  OnChanges,
  OnDestroy,
  PLATFORM_ID,
  signal,
  ViewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { AuthService } from '@dspace/core/auth/auth.service';
import { DSONameService } from '@dspace/core/breadcrumbs/dso-name.service';
import { ConfigurationDataService } from '@dspace/core/data/configuration-data.service';
import { AuthorizationDataService } from '@dspace/core/data/feature-authorization/authorization-data.service';
import { FeatureID } from '@dspace/core/data/feature-authorization/feature-id';
import { SubscriptionsDataService } from '@dspace/core/data/subscriptions-data.service';
import { NotificationsService } from '@dspace/core/notification-system/notifications.service';
import { LinkHeadService } from '@dspace/core/services/link-head.service';
import { DSpaceObject } from '@dspace/core/shared/dspace-object.model';
import { getFirstCompletedRemoteData } from '@dspace/core/shared/operators';
import {
  NgbDropdown,
  NgbDropdownItem,
  NgbDropdownMenu,
  NgbDropdownToggle,
  NgbModal,
} from '@ng-bootstrap/ng-bootstrap';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';
import {
  combineLatest,
  of,
  Subscription,
} from 'rxjs';
import {
  map,
  switchMap,
  take,
} from 'rxjs/operators';

import { SubscriptionModalComponent } from '../shared/subscriptions/subscription-modal/subscription-modal.component';
import {
  ClipboardNavigator,
  copyToClipboard,
  EmailState,
  emailState,
  FEED_LINK_ATTR,
  feedLinks,
  feedUrl,
  followSettings,
  MENU_PLACEMENT,
  returnPath,
  RSS_LINK_ATTR,
  serviceEnabled,
} from './follow.model';

let nextId = 0;

@Component({
  selector: 'ds-iplweb-follow-button',
  templateUrl: './follow-button.component.html',
  styleUrls: ['./follow-button.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgbDropdown,
    NgbDropdownItem,
    NgbDropdownMenu,
    NgbDropdownToggle,
    TranslateModule,
  ],
})
export class FollowButtonComponent implements OnChanges, OnDestroy {
  /** The community or collection of the page. */
  @Input() dso?: DSpaceObject;

  @ViewChild(NgbDropdown) dropdown?: NgbDropdown;
  @ViewChild('urlField') urlField?: ElementRef<HTMLInputElement>;

  readonly id = `iplweb-follow-${nextId++}`;
  readonly placement = [...MENU_PLACEMENT];
  readonly enabled: boolean;
  /** address of the RSS feed (undefined: the OpenSearch service is off) */
  readonly feed = signal<string | undefined>(undefined);
  readonly email = signal<EmailState>('loading');
  /** administrators see where the e-mails come from */
  readonly admin = signal(false);
  /** copying failed: the address is shown to be copied by hand */
  readonly manual = signal(false);
  /** text of the component's own live region */
  readonly status = signal('');

  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly appConfig = inject(APP_CONFIG, { optional: true }) as AppConfig | null;
  private readonly configuration = inject(ConfigurationDataService);
  private readonly linkHead = inject(LinkHeadService);
  private readonly nameService = inject(DSONameService);
  private readonly auth = inject(AuthService);
  private readonly authorization = inject(AuthorizationDataService);
  private readonly subscriptions = inject(SubscriptionsDataService);
  private readonly modal = inject(NgbModal);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationsService);
  private readonly translate = inject(TranslateService);

  private feedSub?: Subscription;
  private emailSub?: Subscription;

  constructor() {
    this.enabled = followSettings(this.appConfig).enabled;
  }

  ngOnChanges(): void {
    this.feedSub?.unsubscribe();
    this.feed.set(undefined);
    this.email.set('loading');
    const dso = this.dso;
    if (!dso?.uuid) {
      this.removeFeedLinks();
      return;
    }
    this.feedSub = combineLatest([
      this.configuration.findByPropertyName('websvc.opensearch.enable').pipe(getFirstCompletedRemoteData()),
      this.configuration.findByPropertyName('websvc.opensearch.svccontext').pipe(getFirstCompletedRemoteData()),
    ]).subscribe(([enable, context]) => {
      const on = enable.hasSucceeded && serviceEnabled(enable.payload?.values);
      const svc = context.hasSucceeded ? context.payload?.values?.[0] : undefined;
      const base = this.appConfig?.rest?.baseUrl;
      const rss = on ? feedUrl(base, svc, dso.uuid, 'rss') : undefined;
      this.feed.set(rss);
      this.setFeedLinks(this.nameService.getName(dso), rss, on ? feedUrl(base, svc, dso.uuid, 'atom') : undefined);
    });
  }

  ngOnDestroy(): void {
    this.feedSub?.unsubscribe();
    this.emailSub?.unsubscribe();
    this.removeFeedLinks();
  }

  onOpenChange(open: boolean): void {
    if (open) {
      this.refreshEmail();
    } else {
      this.manual.set(false);
      this.status.set('');
    }
  }

  /** E-mail notifications: upstream's subscription dialog (daily / weekly / monthly). */
  subscribe(): void {
    const dso = this.dso;
    if (!dso) {
      return;
    }
    this.dropdown?.close();
    const ref = this.modal.open(SubscriptionModalComponent);
    ref.componentInstance.dso = dso;
    ref.componentInstance.updated.subscribe(() => this.refreshEmail());
  }

  /** The login page, coming back to this page afterwards. */
  login(event?: Event): void {
    event?.preventDefault();
    this.dropdown?.close();
    this.auth.setRedirectUrl(returnPath(this.router.url));
    void this.router.navigate(['/login']);
  }

  async copyFeed(): Promise<void> {
    const url = this.feed();
    if (!url) {
      return;
    }
    let copied = false;
    try {
      copied = await copyToClipboard(this.document.defaultView?.navigator as ClipboardNavigator | undefined, url);
    } catch (error) {
      // an unexpected failure of the Clipboard API: logged, and the address
      // is still offered to copy by hand
      console.error('dspace-iplweb follow: copying the feed address failed', error);
    }
    if (copied) {
      this.dropdown?.close();
      this.notifications.success(this.translate.instant('iplweb.follow.rss.copied'), undefined, { timeOut: 3000 });
      return;
    }
    this.manual.set(true);
    this.status.set(this.translate.instant('iplweb.follow.rss.copy-manually'));
    // after the field is rendered
    setTimeout(() => {
      const field = this.urlField?.nativeElement;
      field?.focus();
      field?.select();
    });
  }

  private refreshEmail(): void {
    const dso = this.dso;
    this.emailSub?.unsubscribe();
    if (!dso || !this.browser) {
      return;
    }
    this.emailSub = this.auth.isAuthenticated().pipe(
      take(1),
      switchMap((authenticated) => {
        if (!authenticated) {
          return of({ state: emailState(false), admin: false });
        }
        return combineLatest([
          this.authorization.isAuthorized(FeatureID.CanSubscribe, dso.self),
          this.authorization.isAuthorized(FeatureID.AdministratorOf),
          this.auth.getAuthenticatedUserFromStore().pipe(take(1)),
        ]).pipe(
          switchMap(([canSubscribe, admin, user]) => (canSubscribe && user
            ? this.subscriptions.getSubscriptionsByPersonDSO(user.id, dso.uuid).pipe(
              getFirstCompletedRemoteData(),
              map((rd) => ({ state: emailState(true, true, (rd.payload?.page?.length ?? 0) > 0), admin })),
            )
            : of({ state: emailState(true, false), admin }))),
        );
      }),
    ).subscribe(({ state, admin }) => {
      this.email.set(state);
      this.admin.set(admin);
    });
  }

  private setFeedLinks(name: string, rss: string | undefined, atom: string | undefined): void {
    this.removeFeedLinks();
    if (!rss && !atom) {
      return;
    }
    // the search results' feed of the patched ds-rss (current filters and
    // sorting) would be a second, less useful feed of the same page
    this.linkHead.removeTag(RSS_LINK_ATTR);
    for (const link of feedLinks(name, rss, atom)) {
      this.linkHead.addTag(link);
    }
  }

  private removeFeedLinks(): void {
    this.linkHead.removeTag(FEED_LINK_ATTR);
  }
}
