// dspace-iplweb quick search: settings, the REST searches of one query, the
// "/" shortcut and opening the dialog (docs/quick-search.md).
import { isPlatformBrowser } from '@angular/common';
import {
  HttpClient,
  HttpErrorResponse,
} from '@angular/common/http';
import {
  DOCUMENT,
  inject,
  Injectable,
  PLATFORM_ID,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import {
  NgbModal,
  NgbModalRef,
} from '@ng-bootstrap/ng-bootstrap';
import {
  catchError,
  forkJoin,
  map,
  Observable,
  of,
  throwError,
} from 'rxjs';

import {
  addRecent,
  buildGroups,
  isShortcut,
  parseRecent,
  QuickSearchAnswers,
  QuickSearchGroup,
  quickSearchRequests,
  QuickSearchRequest,
  quickSearchSettings,
  QuickSearchSettings,
} from './quick-search.model';

const RECENT_KEY = 'dsIplwebQuickSearchRecent';

/** Statuses of a search the repository cannot run (unknown filter or facet): an empty group, not an error. */
const UNSUPPORTED = [400, 404, 422];

@Injectable({ providedIn: 'root' })
export class QuickSearchService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly modal = inject(NgbModal);
  private readonly doc = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly appConfig = inject(APP_CONFIG) as AppConfig;
  readonly settings: QuickSearchSettings = quickSearchSettings(this.appConfig);
  private shortcutBound = false;
  private dialog: NgbModalRef | null = null;

  /** Listen for "/" anywhere on the page (browser only, once). */
  bindShortcut(): void {
    if (!this.browser || this.shortcutBound || !this.settings.enabled) {
      return;
    }
    this.shortcutBound = true;
    this.doc.addEventListener('keydown', (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target as HTMLElement : null;
      if (!isShortcut(event, target) || this.modal.hasOpenModals()) {
        return;
      }
      event.preventDefault();
      this.open();
    });
  }

  /** The header magnifier and the shortcut: the dialog, or the search page when the dialog is off. */
  open(): void {
    if (!this.settings.enabled) {
      void this.router.navigate(['/search']);
      return;
    }
    if (this.dialog) {
      return;
    }
    // Loaded on first use: the dialog is not in the page until someone searches.
    void import('./quick-search-dialog.component').then(({ QuickSearchDialogComponent }) => {
      if (this.dialog) {
        return;
      }
      this.dialog = this.modal.open(QuickSearchDialogComponent, {
        ariaLabelledBy: 'iplweb-qs-title',
        windowClass: 'iplweb-qs-window',
        modalDialogClass: 'iplweb-qs-dialog',
        backdropClass: 'iplweb-qs-backdrop',
        fullscreen: 'sm',
        scrollable: true,
        size: 'lg',
      });
      const done = () => {
        this.dialog = null;
      };
      this.dialog.result.then(done, done);
    });
  }

  /** The result groups for a query (all requests together; a failed one leaves its group empty). */
  search(query: string): Observable<QuickSearchGroup[]> {
    const base = this.appConfig.rest.baseUrl;
    const size = this.settings.resultsPerGroup;
    const requests = quickSearchRequests(base, query, size);
    const calls: Record<string, Observable<unknown>> = {};
    for (const r of requests) {
      calls[r.id] = this.get(r);
    }
    return forkJoin(calls).pipe(
      map((answers) => buildGroups(answers as QuickSearchAnswers, query, size)),
    );
  }

  private get(r: QuickSearchRequest): Observable<unknown> {
    return this.http.get(r.url).pipe(
      catchError((e: unknown) => {
        if (!(e instanceof HttpErrorResponse)) {
          return throwError(() => e);
        }
        if (r.fallbackUrl && UNSUPPORTED.includes(e.status)) {
          return this.http.get(r.fallbackUrl).pipe(catchError((e2: unknown) => this.failed(r, e2)));
        }
        return this.failed(r, e);
      }),
    );
  }

  /** A group whose search failed stays empty; the others are still shown. */
  private failed(r: QuickSearchRequest, e: unknown): Observable<unknown> {
    if (!(e instanceof HttpErrorResponse)) {
      return throwError(() => e);
    }
    if (!UNSUPPORTED.includes(e.status)) {
      console.warn(`quick search: ${r.id} failed (HTTP ${e.status})`, e.message);
    }
    return of(undefined);
  }

  // ------------------------------------------------------ recent searches

  recent(): string[] {
    return parseRecent(this.storage()?.getItem(RECENT_KEY) ?? null);
  }

  remember(query: string): void {
    try {
      this.storage()?.setItem(RECENT_KEY, JSON.stringify(addRecent(this.recent(), query)));
    } catch (e) {
      if (!(e instanceof DOMException)) {
        throw e;
      }
      // storage full or blocked: the search works without remembering it
    }
  }

  forget(): void {
    try {
      this.storage()?.removeItem(RECENT_KEY);
    } catch (e) {
      if (!(e instanceof DOMException)) {
        throw e;
      }
      // storage blocked: nothing was stored
    }
  }

  private storage(): Storage | null {
    if (!this.browser) {
      return null;
    }
    try {
      return this.doc.defaultView?.localStorage ?? null;
    } catch (e) {
      if (e instanceof DOMException) {
        return null; // storage blocked (privacy settings): no recent searches
      }
      throw e;
    }
  }
}
