// dspace-iplweb file downloads report (docs/statistics-downloads.md): the page
// /statistics/downloads (site administrators: siteAdministratorGuard on the
// route, and the endpoint answers nobody else). The form's values are the
// URL's parameters (from, to, scope, zero), so a report can be bookmarked and
// the statistics pages of communities and collections link to their own.
// The report and the exports are read in the browser only: the SSR server
// has no user session.
import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectorRef,
  Component,
  DestroyRef,
  inject,
  OnInit,
  PLATFORM_ID,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import {
  ActivatedRoute,
  Router,
  RouterLink,
} from '@angular/router';
import { LocaleService } from '@dspace/core/locale/locale.service';
import { TranslateModule } from '@ngx-translate/core';
import {
  catchError,
  map,
  of,
  switchMap,
  take,
} from 'rxjs';

import {
  DownloadsQuery,
  DownloadsReport,
  paramsFromQuery,
  queryError,
  queryFromParams,
  ScopeOption,
  sortScopes,
} from './downloads.model';
import {
  DownloadsError,
  DownloadsService,
} from './downloads.service';

@Component({
  selector: 'ds-iplweb-statistics-downloads',
  templateUrl: './downloads-page.component.html',
  styleUrls: ['./downloads-page.component.scss'],
  imports: [
    FormsModule,
    RouterLink,
    TranslateModule,
  ],
})
export class DownloadsPageComponent implements OnInit {
  private readonly service = inject(DownloadsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly locale = inject(LocaleService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  /** the form (edited), and the query of the report shown */
  form: DownloadsQuery = queryFromParams({}, new Date());
  shown: DownloadsQuery | null = null;
  report: DownloadsReport | null = null;
  loading = false;
  /** translation key of the error below iplweb.statistics-downloads.error., and the server's message */
  error: string | null = null;
  errorDetail: string | null = null;
  formError: string | null = null;
  scopes: ScopeOption[] = [];
  exporting: 'csv' | 'xlsx' | null = null;
  exportError: string | null = null;
  lang = 'en';

  ngOnInit(): void {
    this.locale.getCurrentLanguageCode().pipe(take(1)).subscribe((lang) => {
      this.lang = lang || 'en';
    });
    if (!this.browser) {
      return;
    }
    this.service.scopes$().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (scopes) => {
        this.scopes = sortScopes(scopes, this.lang);
        this.cdr.markForCheck();
      },
      // without the list the form still works for the whole repository
      error: () => {
        this.scopes = [];
        this.cdr.markForCheck();
      },
    });
    this.route.queryParams.pipe(
      switchMap((params) => {
        const query = queryFromParams(params, new Date());
        this.form = { ...query };
        this.shown = query;
        this.report = null;
        this.error = null;
        this.errorDetail = null;
        this.loading = true;
        this.cdr.markForCheck();
        // a failed report must not end the subscription: the next query loads again
        return this.service.report$(query, this.lang).pipe(
          map((report) => ({ report, error: null as unknown })),
          catchError((error: unknown) => of({ report: null, error })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ report, error }) => {
      this.loading = false;
      this.report = report;
      if (error) {
        this.error = error instanceof DownloadsError ? error.key : 'server';
        this.errorDetail = error instanceof DownloadsError ? error.detail : null;
      }
      this.cdr.markForCheck();
    });
  }

  /** "Show": the form's values become the URL's, which loads the report. */
  submit(): void {
    this.formError = queryError(this.form);
    if (this.formError) {
      return;
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: paramsFromQuery(this.form),
    });
  }

  /** Name of the scope shown, from the report (the server's) or the list. */
  scopeName(): string | null {
    if (this.report?.scope?.name) {
      return this.report.scope.name;
    }
    return this.scopes.find((s) => s.id === this.shown?.scope)?.name ?? null;
  }

  /** CSV or XLSX of the report shown, saved under the server's file name. */
  download(format: 'csv' | 'xlsx'): void {
    if (!this.shown || this.exporting) {
      return;
    }
    this.exporting = format;
    this.exportError = null;
    this.service.file$(this.shown, format, this.lang).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (file) => {
        const url = URL.createObjectURL(file.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        this.exporting = null;
        this.cdr.markForCheck();
      },
      error: (e: unknown) => {
        this.exporting = null;
        this.exportError = e instanceof DownloadsError ? e.key : 'server';
        this.cdr.markForCheck();
      },
    });
  }
}
