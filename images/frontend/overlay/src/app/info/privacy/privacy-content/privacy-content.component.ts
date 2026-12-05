// dspace-iplweb: replaces the upstream component (which has no logic) so the
// privacy statement can be edited by administrators: Site metadata
// "dspace.cms.privacy-statement" ("Edit CMS metadata", one value per
// language), shown like the end user agreement's dc.rights. The template is
// patched at build time (images/frontend/site/patch-templates.js): Site
// metadata > site/texts/privacy.<lang>.html > upstream text. Language rule:
// ../../site-text.util.ts.
import { AsyncPipe } from '@angular/common';
import {
  Component,
  inject,
  OnDestroy,
  OnInit,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { SiteDataService } from '@dspace/core/data/site-data.service';
import { LocaleService } from '@dspace/core/locale/locale.service';
import { TranslateModule } from '@ngx-translate/core';
import {
  BehaviorSubject,
  combineLatest,
  Subscription,
} from 'rxjs';
import { MarkdownViewerComponent } from 'src/app/shared/markdown-viewer/markdown-viewer.component';

import { siteTextFor } from '../../site-text.util';

@Component({
  selector: 'ds-privacy-content',
  templateUrl: './privacy-content.component.html',
  styleUrls: ['./privacy-content.component.scss'],
  imports: [
    AsyncPipe,
    MarkdownViewerComponent,
    RouterLink,
    TranslateModule,
  ],
})
/**
 * Component displaying the contents of the Privacy Statement
 */
export class PrivacyContentComponent implements OnInit, OnDestroy {

  PRIVACY_TEXT_METADATA = 'dspace.cms.privacy-statement';

  privacyText$: BehaviorSubject<string | null> = new BehaviorSubject(null);

  private readonly appConfig: AppConfig = inject(APP_CONFIG);
  private readonly siteService = inject(SiteDataService);
  private readonly localeService = inject(LocaleService);
  private subs: Subscription[] = [];

  ngOnInit(): void {
    this.subs.push(
      combineLatest([this.siteService.find(), this.localeService.getCurrentLanguageCode()]).subscribe(([site, langCode]) => {
        this.privacyText$.next(siteTextFor(site?.metadataAsList, this.PRIVACY_TEXT_METADATA,
          langCode, this.appConfig.fallbackLanguage));
      }),
    );
  }

  ngOnDestroy(): void {
    this.subs.forEach((sub) => sub.unsubscribe());
  }
}
