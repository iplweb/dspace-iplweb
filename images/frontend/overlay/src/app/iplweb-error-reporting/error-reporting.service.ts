/**
 * dspace-iplweb: optional error reporting to Sentry/GlitchTip
 * (docs/error-reporting.md).
 *
 * Browser: with a DSN in the configuration (errorReporting.dsn, written by
 * apply-site.js from SENTRY_DSN_FRONTEND / SENTRY_DSN), the Sentry SDK is
 * loaded in a separate chunk after the app starts; errors Angular catches
 * before it is ready are kept (up to 20) and sent then. Without a DSN nothing
 * is loaded and nothing is sent.
 *
 * Server (SSR): errors go to the reporter the SSR instrumentation registered
 * (globalThis.__dspaceIplwebErrorReporter, set only when a DSN is configured;
 * images/frontend/error-reporting/ssr/instrument.ts).
 */
import { isPlatformBrowser } from '@angular/common';
import {
  EnvironmentProviders,
  ErrorHandler,
  inject,
  Injectable,
  PLATFORM_ID,
  provideAppInitializer,
  Provider,
} from '@angular/core';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';

import {
  ERROR_REPORTING_DEFAULTS,
  ErrorReportingConfig,
} from './error-reporting.model';

const MAX_QUEUED = 20;

interface ServerReporter {
  captureException(error: unknown, context?: Record<string, unknown>): void;
}

@Injectable({ providedIn: 'root' })
export class IplwebErrorReporter {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly appConfig = inject(APP_CONFIG) as AppConfig & { errorReporting?: Partial<ErrorReportingConfig> };
  private report?: (error: unknown) => void;
  private queue: unknown[] = [];
  private started = false;
  /** No DSN, or the SDK failed to load: errors are not kept. */
  private disabled = false;

  /** Load the SDK in the browser if a DSN is configured (called once, from an app initializer). */
  start(): void {
    if (this.started || !isPlatformBrowser(this.platformId)) {
      return;
    }
    this.started = true;
    const config: ErrorReportingConfig = { ...ERROR_REPORTING_DEFAULTS, ...(this.appConfig?.errorReporting ?? {}) };
    if (!config.dsn) {
      this.disabled = true;
      this.queue = [];
      return;
    }
    import('./sentry-browser').then(
      (sdk) => {
        const report = sdk.startSentry(config);
        this.report = report;
        const queued = this.queue;
        this.queue = [];
        queued.forEach((error) => report(error));
      },
      (error: unknown) => {
        // E.g. a chunk removed by a new deployment: the app works on without reports.
        console.warn('Error reporting could not be loaded:', error);
        this.disabled = true;
        this.queue = [];
      },
    );
  }

  capture(error: unknown): void {
    if (!isPlatformBrowser(this.platformId)) {
      const reporter = (globalThis as { __dspaceIplwebErrorReporter?: ServerReporter }).__dspaceIplwebErrorReporter;
      reporter?.captureException(error, { tags: { ssr: 'angular' } });
      return;
    }
    if (this.report) {
      this.report(error);
    } else if (!this.disabled && this.queue.length < MAX_QUEUED) {
      // Before start() or while the SDK is loading.
      this.queue.push(error);
    }
  }
}

/** Angular's error handler (logs to the console as before), also reporting the error. */
@Injectable()
export class IplwebErrorHandler extends ErrorHandler {
  private readonly reporter = inject(IplwebErrorReporter);

  override handleError(error: unknown): void {
    super.handleError(error);
    this.reporter.capture(error);
  }
}

/** Registered in src/app/app.config.ts by images/frontend/error-reporting/build.js. */
export function provideIplwebErrorReporting(): (Provider | EnvironmentProviders)[] {
  return [
    { provide: ErrorHandler, useClass: IplwebErrorHandler },
    provideAppInitializer(() => inject(IplwebErrorReporter).start()),
  ];
}
