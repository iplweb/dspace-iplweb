// dspace-iplweb: the upstream component with one change: the Site "dc.rights"
// value is picked by siteTextFor() (current language, no language, the
// default UI language, English) instead of current language or English only,
// the same rule as the privacy statement and the deposit licence.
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
  selector: 'ds-end-user-agreement-content',
  templateUrl: './end-user-agreement-content.component.html',
  styleUrls: ['./end-user-agreement-content.component.scss'],
  imports: [
    AsyncPipe,
    MarkdownViewerComponent,
    RouterLink,
    TranslateModule,
  ],
})
/**
 * Component displaying the contents of the End User Agreement
 */
export class EndUserAgreementContentComponent implements OnInit, OnDestroy {

  USER_AGREEMENT_TEXT_METADATA = 'dc.rights';

  subs: Subscription[] = [];

  userAgreementText$: BehaviorSubject<string | null> = new BehaviorSubject(null);

  fallbackText = 'info.end-user-agreement.content.fallback';

  private readonly appConfig: AppConfig = inject(APP_CONFIG);

  constructor(private siteService: SiteDataService,
              private localeService: LocaleService,
  ) {
  }

  ngOnInit(): void {
    this.subs.push(
      combineLatest([this.siteService.find(), this.localeService.getCurrentLanguageCode()]).subscribe(([site, langCode]) => {
        this.userAgreementText$.next(siteTextFor(site?.metadataAsList, this.USER_AGREEMENT_TEXT_METADATA,
          langCode, this.appConfig.fallbackLanguage));
      }),
    );
  }

  ngOnDestroy(): void {
    this.subs.forEach((sub) => sub.unsubscribe());
  }
}
