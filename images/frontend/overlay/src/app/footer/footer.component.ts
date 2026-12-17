// dspace-iplweb: the upstream component (DSpace 10.2; unchanged since 10.1) plus the editable
// bottom bar: when the Site field "dspace.cms.footer-bottom" ("Site texts" ->
// "Bottom footer bar") has text for the current language (same language rule
// as the other texts, siteTextFor), the bar shows it (sanitised HTML, through
// ds-markdown-viewer like the other texts) instead of the DSpace copyright
// line and the links; empty: the upstream bar. In that text:
//   - {year} is replaced by the current year;
//   - a link to "#cookie-settings" opens the cookie settings (the upstream
//     "Cookie settings" button);
//   - links to UI paths ("/info/privacy") navigate inside the app.
// The versions after "DSpace software" and "dspace-iplweb" in the stock bar
// come from the configuration's footerVersions (apply-site.js, image versions;
// none with CREDIT_VERSIONS=0).
// The template is patched in images/frontend/site/patch-templates.js.
import {
  AsyncPipe,
  DatePipe,
} from '@angular/common';
import {
  Component,
  Inject,
  OnInit,
  Optional,
} from '@angular/core';
import {
  Router,
  RouterLink,
} from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { NotifyInfoService } from '@dspace/core/coar-notify/notify-info/notify-info.service';
import { OrejimeService } from '@dspace/core/cookies/orejime.service';
import { AuthorizationDataService } from '@dspace/core/data/feature-authorization/authorization-data.service';
import { FeatureID } from '@dspace/core/data/feature-authorization/feature-id';
import { SiteDataService } from '@dspace/core/data/site-data.service';
import { LocaleService } from '@dspace/core/locale/locale.service';
import { hasValue } from '@dspace/shared/utils/empty.util';
import { TranslateModule } from '@ngx-translate/core';
import { siteTextFor } from 'src/app/info/site-text.util';
import {
  combineLatest,
  map,
  Observable,
  of,
  take,
} from 'rxjs';

import { MarkdownViewerComponent } from '../shared/markdown-viewer/markdown-viewer.component';
import { footerVersions } from './footer-versions';

@Component({
  selector: 'ds-base-footer',
  styleUrls: ['footer.component.scss', 'iplweb-footer-bottom.scss'],
  templateUrl: 'footer.component.html',
  imports: [
    AsyncPipe,
    DatePipe,
    MarkdownViewerComponent,
    RouterLink,
    TranslateModule,
  ],
})
export class FooterComponent implements OnInit {
  dateObj: number = Date.now();
  /** dspace-iplweb: " 10.2" after "DSpace software", '' without a version */
  dspaceVersionSuffix = '';
  /** dspace-iplweb: " 0.5.2" after "dspace-iplweb", '' without a version */
  iplwebVersionSuffix = '';

  /**
   * A boolean representing if to show or not the top footer container
   */
  showTopFooter = false;
  showCookieSettings = false;
  showPrivacyPolicy: boolean;
  showEndUserAgreement: boolean;
  showSendFeedback$: Observable<boolean>;
  coarLdnEnabled$: Observable<boolean>;
  footerMetadataValue$: Observable<string>;
  /** dspace-iplweb: text of the bottom bar ('' = upstream bar) */
  footerBottomText$: Observable<string>;

  constructor(
    @Optional() public cookies: OrejimeService,
    protected authorizationService: AuthorizationDataService,
    protected notifyInfoService: NotifyInfoService,
    @Inject(APP_CONFIG) protected appConfig: AppConfig,
    private siteService: SiteDataService,
    private locale: LocaleService,
    private router: Router,
  ) {
  }

  ngOnInit(): void {
    this.showCookieSettings = this.appConfig.info.enableCookieConsentPopup;
    this.showPrivacyPolicy = this.appConfig.info.enablePrivacyStatement;
    this.showEndUserAgreement = this.appConfig.info.enableEndUserAgreement;
    this.coarLdnEnabled$ = this.appConfig.info.enableCOARNotifySupport ? this.notifyInfoService.isCoarConfigEnabled() : of(false);
    this.showSendFeedback$ = this.authorizationService.isAuthorized(FeatureID.CanSendFeedback);
    this.showTopFooter = this.appConfig.homePage.showTopFooter;
    const versions = footerVersions(this.appConfig);
    this.dspaceVersionSuffix = versions.dspace ? ` ${versions.dspace}` : '';
    this.iplwebVersionSuffix = versions.dspaceIplweb ? ` ${versions.dspaceIplweb}` : '';

    this.footerMetadataValue$ = combineLatest({
      site$: this.siteService.find().pipe(
        take(1),
      ),
      language$: this.locale.getCurrentLanguageCode(),
    }).pipe(
      take(1),
      map(({ site$, language$ }) => site$?.firstMetadataValue('dspace.cms.footer', { language: language$ })),
    );

    this.footerBottomText$ = combineLatest([
      this.siteService.find().pipe(take(1)),
      this.locale.getCurrentLanguageCode(),
    ]).pipe(
      map(([site, language]) => siteTextFor(site?.metadataAsList, 'dspace.cms.footer-bottom',
        language, this.appConfig.fallbackLanguage)
        .replace(/\{year\}/g, String(new Date(this.dateObj).getFullYear()))),
    );
  }

  /**
   * dspace-iplweb: links in the bottom bar text: "#cookie-settings" opens the
   * cookie settings, UI paths navigate without reloading the app.
   */
  onFooterBottomClick(event: MouseEvent) {
    const link = (event.target as HTMLElement)?.closest?.('a');
    const href = link?.getAttribute('href');
    if (!href) {
      return;
    }
    if (href === '#cookie-settings') {
      event.preventDefault();
      this.openCookieSettings();
    } else if (href.startsWith('/') && !href.startsWith('//') && !link.target
      && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      void this.router.navigateByUrl(href);
    }
  }

  openCookieSettings() {
    if (hasValue(this.cookies) && this.cookies.showSettings instanceof Function) {
      this.cookies.showSettings();
    }
    return false;
  }
}
