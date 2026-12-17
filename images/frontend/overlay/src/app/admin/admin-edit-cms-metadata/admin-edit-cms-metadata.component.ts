// dspace-iplweb: "Site texts" (upstream "Edit CMS metadata"), rewritten for
// people rather than metadata keys:
//   - the fields are listed with a name, where they appear and a link to that
//     page, instead of a drop-down of field keys;
//   - HTML texts get a WYSIWYG editor (shared/iplweb-html-editor/), the deposit
//     licence (plain text, stored with each item as license.txt) a monospace
//     text box;
//   - one tab per UI language, as before one value per language;
//   - the top footer is always listed (the footer template is patched to show
//     it when it has text, see images/frontend/site/patch-templates.js).
// Saving works as upstream: all values of the field are replaced by the
// non-empty texts, one per language.
import { AsyncPipe } from '@angular/common';
import {
  Component,
  OnInit,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthorizationDataService } from '@dspace/core/data/feature-authorization/authorization-data.service';
import { FeatureID } from '@dspace/core/data/feature-authorization/feature-id';
import { NotificationsService } from '@dspace/core/notification-system/notifications.service';
import {
  TranslateLoader,
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';
import { Operation } from 'fast-json-patch';
import {
  BehaviorSubject,
  combineLatest,
  take,
} from 'rxjs';

import { environment } from '../../../environments/environment';
import { SiteDataService } from '../../core/data/site-data.service';
import { getFirstCompletedRemoteData } from '../../core/shared/operators';
import { Site } from '../../core/shared/site.model';
import { footerVersions } from '../../footer/footer-versions';
import { HtmlEditorComponent } from '../../shared/iplweb-html-editor/html-editor.component';

/** A Site text: how it is edited and where it is shown. */
export interface SiteTextField {
  /** metadata field, e.g. dspace.cms.home-news */
  key: string;
  /** html: WYSIWYG editor; text: plain text box */
  format: 'html' | 'text';
  /** page showing the text, if there is one */
  link?: string;
}

/** The fields this stack knows; others listed in cms.metadataList get a generic entry. */
const KNOWN_FIELDS: SiteTextField[] = [
  { key: 'dspace.cms.home-header', format: 'html', link: '/home' },
  { key: 'dspace.cms.home-news', format: 'html', link: '/home' },
  { key: 'dspace.cms.footer', format: 'html', link: '/home' },
  { key: 'dspace.cms.footer-bottom', format: 'html', link: '/home' },
  { key: 'dspace.cms.privacy-statement', format: 'html', link: '/info/privacy' },
  { key: 'dc.rights', format: 'html', link: '/info/end-user-agreement' },
  { key: 'dspace.cms.deposit-license', format: 'text' },
];

@Component({
  selector: 'ds-edit-homepage-metadata',
  templateUrl: './admin-edit-cms-metadata.component.html',
  styleUrls: ['./admin-edit-cms-metadata.component.scss'],
  imports: [
    AsyncPipe,
    FormsModule,
    HtmlEditorComponent,
    RouterLink,
    TranslateModule,
  ],
})
export class AdminEditCmsMetadataComponent implements OnInit {
  /** the field being edited */
  selected: SiteTextField | undefined;
  editMode: BehaviorSubject<boolean> = new BehaviorSubject(false);
  /** language code → label, UI languages in configuration order */
  languages: { code: string, label: string }[] = [];
  /** language tab shown */
  activeLanguage: string;
  /** language → text being edited */
  selectedMetadataValues: Map<string, string> = new Map();
  site: Site;
  fields: SiteTextField[] = [];
  saving = false;

  constructor(
    private siteService: SiteDataService,
    private notificationsService: NotificationsService,
    private translateService: TranslateService,
    private authorizationService: AuthorizationDataService,
    private translateLoader: TranslateLoader,
  ) {
  }

  ngOnInit(): void {
    this.languages = environment.languages.filter((language) => language.active)
      .map((language) => ({ code: language.code, label: language.label }));
    // Known fields in page order (home page, footer, info pages, licence), then the others.
    const order = (key: string) => {
      const i = KNOWN_FIELDS.findIndex((f) => f.key === key);
      return i < 0 ? KNOWN_FIELDS.length : i;
    };
    for (const key of [...environment.cms.metadataList].sort((a, b) => order(a) - order(b))) {
      // As upstream since 10.2: the home page texts can be switched off
      // (homePage.editHomeHeader / editHomeNews, default true). Unlike upstream
      // the footer stays editable without homePage.showTopFooter, because this
      // stack shows its text anyway (site/patch-templates.js).
      if ((key === 'dspace.cms.home-header' && !environment.homePage.editHomeHeader)
        || (key === 'dspace.cms.home-news' && !environment.homePage.editHomeNews)) {
        continue;
      }
      this.fields.push(KNOWN_FIELDS.find((f) => f.key === key) ?? { key, format: 'html' });
    }
    this.refreshSiteWithAllLanguages();
  }

  /** Whether the stack has a name and description for the field (translations iplweb.cms.field.<key>.*). */
  isKnown(field: SiteTextField): boolean {
    return KNOWN_FIELDS.some((f) => f.key === field.key);
  }

  /** Whether the field has text in a language (for the overview). */
  hasText(field: SiteTextField, language: string): boolean {
    return !!this.site?.firstMetadataValue(field.key, { language })?.trim();
  }

  edit(field: SiteTextField) {
    this.selected = field;
    this.selectedMetadataValues = new Map();
    for (const { code } of this.languages) {
      this.selectedMetadataValues.set(code, this.site?.firstMetadataValue(field.key, { language: code }) ?? '');
    }
    this.activeLanguage = this.languages[0]?.code;
    this.editMode.next(true);
  }

  /**
   * Bottom footer bar: puts the upstream bar (copyright line and links, in the
   * language of the tab) into the editor as a starting point. Links the bar
   * shows only in some configurations are included when they are enabled now.
   */
  insertDefaultFooterBottom() {
    const language = this.activeLanguage;
    if (this.selectedMetadataValues.get(language)?.trim()
        && !window.confirm(this.translateService.instant('iplweb.cms.footer-bottom.confirm-replace'))) {
      return;
    }
    combineLatest([
      this.translateLoader.getTranslation(language),
      this.authorizationService.isAuthorized(FeatureID.CanSendFeedback),
    ]).pipe(take(1)).subscribe(([t, feedback]) => {
      const text = (key: string) => escapeHtml(String(t?.[key] ?? key));
      const info = environment.info;
      const links: [string, string][] = [
        ...(info.enableCookieConsentPopup ? [['#cookie-settings', 'footer.link.cookies']] as [string, string][] : []),
        ['/info/accessibility', 'footer.link.accessibility'],
        ...(info.enablePrivacyStatement ? [['/info/privacy', 'footer.link.privacy-policy']] as [string, string][] : []),
        ...(info.enableEndUserAgreement ? [['/info/end-user-agreement', 'footer.link.end-user-agreement']] as [string, string][] : []),
        ...(feedback ? [['/info/feedback', 'footer.link.feedback']] as [string, string][] : []),
      ];
      // the credit after LYRASIS, as in the footer template (patch-templates.js)
      const word = (key: string) => (t?.[key] ? escapeHtml(String(t[key])) : '');
      // with the versions of the footer (footerVersions, CREDIT_VERSIONS)
      const versions = footerVersions(environment);
      const named = (name: string, version?: string) => escapeHtml(version ? `${name} ${version}` : name);
      const credit = [word('iplweb.footer.credit.before'),
        `<a href="https://dspace.iplweb.pl" rel="noopener">${named('dspace-iplweb', versions.dspaceIplweb)}</a>`,
        word('iplweb.footer.credit.after')].filter(Boolean).join(' ');
      const dspace = named(String(t?.['footer.link.dspace'] ?? 'footer.link.dspace'), versions.dspace);
      const html = `<p><a href="https://www.dspace.org/">${dspace}</a> ` +
        `${text('footer.copyright').replace(/\{\{\s*year\s*\}\}/g, '{year}')} ` +
        `<a href="https://www.lyrasis.org/">${text('footer.link.lyrasis')}</a> ${credit}</p>` +
        `<ul>${links.map(([href, key]) => `<li><a href="${href}">${text(key)}</a></li>`).join('')}</ul>`;
      this.selectedMetadataValues.set(language, html);
    });
  }

  back() {
    this.selected = undefined;
    this.editMode.next(false);
  }

  saveMetadata() {
    const operations = this.getOperationsToEditText();
    if (operations.length === 0) {
      this.back();
      return;
    }
    this.saving = true;
    this.siteService.patch(this.site, operations).pipe(getFirstCompletedRemoteData())
      .subscribe((restResponse) => {
        this.saving = false;
        if (restResponse.hasSucceeded) {
          this.site = restResponse.payload;
          this.notificationsService.success(this.translateService.get('admin.edit-cms-metadata.success'));
          this.back();
        } else {
          this.notificationsService.error(this.translateService.get('admin.edit-cms-metadata.error'));
        }
        this.siteService.setStale();
        this.refreshSiteWithAllLanguages();
      });
  }

  private refreshSiteWithAllLanguages() {
    this.siteService.find().subscribe((site) => {
      this.siteService.findByHref(`${site.self}?projection=allLanguages`, false, true).pipe(
        getFirstCompletedRemoteData(),
      ).subscribe((response) => {
        if (response?.hasSucceeded) {
          this.site = response.payload;
        }
      });
    });
  }

  private getOperationsToEditText(): Operation[] {
    const key = this.selected.key;
    const operations: Operation[] = [];
    const nonEmptyValues = Array.from(this.selectedMetadataValues.entries())
      .filter(([, text]) => text && text.trim().length > 0);
    if (this.site.hasMetadata(key)) {
      operations.push({ op: 'remove', path: `/metadata/${key}` });
    }
    nonEmptyValues.forEach(([language, text]) => {
      operations.push({
        op: 'add',
        path: `/metadata/${key}/-`,
        value: { value: text, language },
      });
    });
    return operations;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
