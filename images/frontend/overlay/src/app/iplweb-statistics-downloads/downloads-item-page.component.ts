// dspace-iplweb file downloads report (docs/statistics-downloads.md): one item's
// downloads over time, /statistics/downloads/items/<uuid> (site
// administrators: siteAdministratorGuard on the route, and the endpoint
// answers nobody else). Periods: the last month, 3, 6 and 12 months, since
// the start (the first download, or the day the item was added), or any
// from–to; the URL's parameters from and to keep it bookmarkable. A bar
// chart of the downloads per day, week, month or year (chosen from the
// period's length; the endpoint's interval=), the item's files with their
// downloads, and the same as XLSX or CSV. Read in the browser only: the SSR
// server has no user session.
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
  combineLatest,
  map,
  of,
  switchMap,
  take,
} from 'rxjs';

import {
  Bar,
  bucketLabel,
  chartBars,
  DownloadsQuery,
  DownloadsReport,
  Interval,
  intervalFor,
  isUuid,
  itemQueryFromParams,
  Preset,
  presetOf,
  presetRange,
  PRESETS,
  queryError,
} from './downloads.model';
import {
  DownloadsError,
  DownloadsItem,
  DownloadsService,
} from './downloads.service';

/** The chart's drawing area in SVG units (the SVG scales to the page's width). */
const CHART = { width: 800, height: 220, left: 44, bottom: 28, top: 10 };

@Component({
  selector: 'ds-iplweb-statistics-downloads-item',
  templateUrl: './downloads-item-page.component.html',
  styleUrls: ['./downloads-item-page.component.scss'],
  imports: [
    FormsModule,
    RouterLink,
    TranslateModule,
  ],
})
export class DownloadsItemPageComponent implements OnInit {
  private readonly service = inject(DownloadsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly locale = inject(LocaleService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly chart = CHART;
  readonly presets = PRESETS;
  uuid = '';
  item: DownloadsItem | null = null;
  form = { startDate: '', endDate: '' };
  shown: DownloadsQuery | null = null;
  report: DownloadsReport | null = null;
  interval: Interval = 'month';
  bars: Bar[] = [];
  max = 1;
  loading = false;
  error: string | null = null;
  errorDetail: string | null = null;
  formError: string | null = null;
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
    const id$ = this.route.paramMap.pipe(map((p) => p.get('id') ?? ''));
    id$.pipe(
      switchMap((id) => {
        this.uuid = id.toLowerCase();
        this.item = null;
        if (!isUuid(id)) {
          return of(null);
        }
        return this.service.item$(this.uuid).pipe(catchError((e: unknown) => {
          this.error = e instanceof DownloadsError ? e.key : 'server';
          return of(null);
        }));
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((item) => {
      this.item = item;
      this.cdr.markForCheck();
    });
    combineLatest([id$, this.route.queryParams]).pipe(
      switchMap(([id, params]) => {
        this.report = null;
        this.bars = [];
        this.error = null;
        this.errorDetail = null;
        if (!isUuid(id)) {
          this.error = 'item';
          return of(null);
        }
        const query = itemQueryFromParams(id, params, new Date());
        this.form = { startDate: query.startDate, endDate: query.endDate };
        this.shown = query;
        this.interval = intervalFor(query.startDate, query.endDate);
        this.loading = true;
        this.cdr.markForCheck();
        return this.service.report$(query, this.lang, this.interval).pipe(
          map((report) => ({ report, error: null as unknown })),
          catchError((error: unknown) => of({ report: null, error })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((result) => {
      this.loading = false;
      if (result) {
        this.report = result.report;
        if (result.error) {
          const key = result.error instanceof DownloadsError ? result.error.key : 'server';
          // 404 of an item's report: the item, not a community or collection, is unknown
          this.error = key === 'scope' ? 'item' : key;
          this.errorDetail = result.error instanceof DownloadsError ? result.error.detail : null;
        }
        if (this.report) {
          const drawn = chartBars(this.report.series, this.interval, this.lang,
            CHART.width - CHART.left, CHART.height - CHART.bottom - CHART.top);
          this.bars = drawn.bars;
          this.max = drawn.max;
        }
      }
      this.cdr.markForCheck();
    });
  }

  /** "Since the start": the first download, else the day the item was added. */
  private first(): string | null {
    const days = [this.report?.firstDownload, this.item?.accessioned].filter((d): d is string => !!d);
    return days.length ? days.sort()[0] : null;
  }

  /** URL parameters of a preset period. */
  presetParams(preset: Preset): Record<string, string> {
    const r = presetRange(preset, new Date(), this.first());
    return { from: r.startDate, to: r.endDate };
  }

  /** The preset the period shown is, if any. */
  activePreset(): Preset | null {
    return this.shown ? presetOf(this.shown.startDate, this.shown.endDate, new Date(), this.first()) : null;
  }

  submit(): void {
    this.formError = queryError({ ...this.form, scope: null, zero: false });
    if (this.formError) {
      return;
    }
    void this.router.navigate([], { relativeTo: this.route, queryParams: { from: this.form.startDate, to: this.form.endDate } });
  }

  /** The period in words: "1.01.2026 – 31.12.2026". */
  periodLabel(): string {
    if (!this.shown) {
      return '';
    }
    return `${bucketLabel(this.shown.startDate, 'day', this.lang)} – ${bucketLabel(this.shown.endDate, 'day', this.lang)}`;
  }

  /** Lines of the y axis: 0, the top and, when it is a whole number, half of it. */
  axis(): { y: number, value: number }[] {
    const h = CHART.height - CHART.bottom - CHART.top;
    return [0, 0.5, 1].filter((f) => Number.isInteger(this.max * f))
      .map((f) => ({ y: CHART.top + h - f * h, value: this.max * f }));
  }

  /** Back to the report of the whole repository, for the same period. */
  backParams(): Record<string, string> {
    return this.shown ? { from: this.shown.startDate, to: this.shown.endDate } : {};
  }

  download(format: 'csv' | 'xlsx'): void {
    if (!this.shown || this.exporting) {
      return;
    }
    this.exporting = format;
    this.exportError = null;
    this.service.file$(this.shown, format, this.lang).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (file) => {
        this.service.save(file);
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
