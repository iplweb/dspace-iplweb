// dspace-iplweb file downloads report (docs/statistics-downloads.md): requests of the
// page. HttpClient to the REST API's own address, so DSpace's auth
// interceptor adds the user's token (the endpoint answers site
// administrators only), as the appearance designer does.
import {
  HttpClient,
  HttpErrorResponse,
} from '@angular/common/http';
import {
  inject,
  Injectable,
} from '@angular/core';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import {
  catchError,
  EMPTY,
  expand,
  forkJoin,
  map,
  Observable,
  reduce,
  throwError,
} from 'rxjs';

import {
  DownloadsQuery,
  DownloadsReport,
  downloadsUrl,
  Interval,
  errorKey,
  exportName,
  filenameFromDisposition,
  isUuid,
  parseReport,
  ScopeOption,
} from './downloads.model';

/** A failed request, with the translation key of its message and the server's own message, if any. */
export class DownloadsError extends Error {
  constructor(public readonly key: string, public readonly detail: string | null = null) {
    super(key);
  }
}

/** The item of an item's downloads page. */
export interface DownloadsItem {
  id: string;
  name: string;
  /** YYYY-MM-DD or null */
  accessioned: string | null;
  handle: string | null;
}

/** A file to save: the server's name and the bytes. */
export interface DownloadsFile {
  name: string;
  blob: Blob;
}

const PAGE_SIZE = 100;
/** Communities or collections read for the scope list at most (pages of PAGE_SIZE). */
const MAX_PAGES = 50;

@Injectable({ providedIn: 'root' })
export class DownloadsService {
  private readonly http = inject(HttpClient);
  private readonly appConfig: AppConfig = inject(APP_CONFIG);

  private get api(): string {
    return `${this.appConfig.rest.baseUrl.replace(/\/$/, '')}/api`;
  }

  /** The report as the page shows it. */
  report$(query: DownloadsQuery, lang: string, interval: Interval | null = null): Observable<DownloadsReport> {
    return this.http.get<unknown>(downloadsUrl(this.api, query, 'json', lang, interval)).pipe(
      catchError((e: unknown) => throwError(() => this.failure(e))),
      map((body) => {
        const report = parseReport(body);
        if (!report) {
          throw new DownloadsError('server');
        }
        return report;
      }),
    );
  }

  /** The report as a file (CSV or XLSX) with the server's file name. */
  file$(query: DownloadsQuery, format: 'csv' | 'xlsx', lang: string): Observable<DownloadsFile> {
    return this.http.get(downloadsUrl(this.api, query, format, lang), { observe: 'response', responseType: 'blob' }).pipe(
      catchError((e: unknown) => throwError(() => this.failure(e))),
      map((response) => ({
        name: filenameFromDisposition(response.headers.get('Content-Disposition'), exportName(query, format)),
        blob: response.body ?? new Blob([]),
      })),
    );
  }

  /**
   * The item of an item's page: its name, the day it was added
   * (dc.date.accessioned, the start of "since the start" without downloads)
   * and its page's address.
   */
  item$(uuid: string): Observable<DownloadsItem> {
    return this.http.get<any>(`${this.api}/core/items/${uuid}`).pipe(
      catchError((e: unknown) => throwError(() => (e instanceof HttpErrorResponse && e.status === 404
        ? new DownloadsError('item') : this.failure(e)))),
      map((body) => {
        const accessioned = body?.metadata?.['dc.date.accessioned']?.[0]?.value;
        return {
          id: uuid,
          name: typeof body?.name === 'string' ? body.name : uuid,
          accessioned: typeof accessioned === 'string' && /^\d{4}-\d{2}-\d{2}/.test(accessioned) ? accessioned.slice(0, 10) : null,
          handle: typeof body?.handle === 'string' ? body.handle : null,
        };
      }),
    );
  }

  /** Communities and collections for the scope list (all pages). */
  scopes$(): Observable<ScopeOption[]> {
    const read = (type: 'community' | 'collection', plural: string) => {
      const page = (n: number) => this.http.get<any>(`${this.api}/core/${plural}?page=${n}&size=${PAGE_SIZE}`).pipe(
        map((body) => ({
          n,
          last: !body?.page || n + 1 >= Math.min(body.page.totalPages ?? 0, MAX_PAGES),
          options: (body?._embedded?.[plural] ?? [])
            .filter((o: any) => isUuid(o?.uuid ?? o?.id))
            .map((o: any) => ({ id: String(o.uuid ?? o.id), name: String(o.name ?? ''), type })),
        })),
      );
      return page(0).pipe(
        expand((p) => (p.last ? EMPTY : page(p.n + 1))),
        reduce((all: ScopeOption[], p) => all.concat(p.options), []),
      );
    };
    return forkJoin([read('community', 'communities'), read('collection', 'collections')]).pipe(
      map(([communities, collections]) => communities.concat(collections)),
    );
  }

  /** Saves a file in the browser under its name (a temporary link to the blob). */
  save(file: DownloadsFile): void {
    const url = URL.createObjectURL(file.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  private failure(e: unknown): DownloadsError {
    if (e instanceof DownloadsError) {
      return e;
    }
    if (e instanceof HttpErrorResponse) {
      const detail = typeof e.error === 'object' && e.error && typeof e.error.message === 'string' ? e.error.message : null;
      return new DownloadsError(errorKey(e.status), detail);
    }
    return new DownloadsError('server');
  }
}
