// dspace-iplweb two-factor login (docs/two-factor.md): /profile/two-factor, the
// user's own second step. Every change is confirmed with the password (while it
// is off) or a code or security key (once it is on), checked by the backend.
// The app's key and the recovery codes are kept only in this component.
import {
  DatePipe,
  isPlatformBrowser,
} from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  OnInit,
  PLATFORM_ID,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';
import { Observable } from 'rxjs';

import { SecondStepComponent } from './second-step.component';
import {
  ACTIONS,
  errorKey,
  grouped,
  qrPath,
  SecondStep,
  Started,
  TwoFactorAction,
  TwoFactorKey,
  TwoFactorState,
} from './two-factor.model';
import {
  KeysUnsupportedError,
  TwoFactorService,
} from './two-factor.service';

type View =
  | { kind: 'loading' | 'unavailable' | 'state' }
  | { kind: 'confirm'; action: TwoFactorAction; key?: TwoFactorKey }
  | { kind: 'app'; started: Started }
  | { kind: 'key'; started: Started }
  | { kind: 'codes'; codes: string[] };

@Component({
  selector: 'ds-iplweb-two-factor-page',
  templateUrl: './two-factor-page.component.html',
  styleUrls: ['./two-factor-page.component.scss'],
  imports: [
    DatePipe,
    FormsModule,
    RouterLink,
    SecondStepComponent,
    TranslateModule,
  ],
})
export class TwoFactorPageComponent implements OnInit {
  private readonly service = inject(TwoFactorService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');

  readonly actions = ACTIONS;
  readonly grouped = grouped;
  readonly state = signal<TwoFactorState | null>(null);
  readonly view = signal<View>({ kind: 'loading' });
  /** The second step that confirms a change, once it is on. */
  readonly step = signal<SecondStep | null>(null);
  readonly busy = signal(false);
  /** Translation keys of the messages over the view. */
  readonly error = signal<string | null>(null);
  readonly done = signal<string | null>(null);
  readonly qr = computed(() => {
    const view = this.view();
    return view.kind === 'app' && view.started.qr ? qrPath(view.started.qr) : null;
  });
  readonly title = computed(() => {
    const view = this.view();
    switch (view.kind) {
      case 'confirm': return this.label(view.action);
      case 'app': return 'iplweb.two-factor.action.app';
      case 'key': return 'iplweb.two-factor.action.key';
      case 'codes': return 'iplweb.two-factor.codes.title';
      default: return 'iplweb.two-factor.title';
    }
  });

  password = '';
  code = '';
  keyName = '';

  ngOnInit(): void {
    if (this.browser) {
      this.load();
    }
  }

  /** "Set up the app" is about another phone when there is one already. */
  label(action: TwoFactorAction): string {
    return `iplweb.two-factor.action.${action === 'app' && this.state()?.totp ? 'app-again' : action}`;
  }

  note(action: TwoFactorAction): string | undefined {
    return action === 'app' && this.state()?.totp ? 'iplweb.two-factor.confirm.app-again' : ACTIONS[action].note;
  }

  start(action: TwoFactorAction, key?: TwoFactorKey): void {
    this.done.set(null);
    this.error.set(null);
    this.show({ kind: 'confirm', action, key });
    this.askConfirmation(null);
  }

  cancel(): void {
    this.error.set(null);
    this.show({ kind: 'state' });
  }

  /** Confirmed with a password, a code or a key: do it. */
  confirm(answer: { password?: string; code?: string; assertion?: string }): void {
    const view = this.view();
    if (view.kind !== 'confirm') {
      return;
    }
    const { action, key } = view;
    this.password = '';
    this.send(this.service.post$<Started & { recoveryCodes?: string[] }>(ACTIONS[action].path, {
      ...answer,
      ticket: answer.assertion ? this.step()?.ticket : null,
      id: key?.id,
    }), (body) => {
      if (action === 'app' || action === 'key') {
        this.code = '';
        this.keyName = this.translate.instant('iplweb.two-factor.keys.unnamed');
        this.show({ kind: action, started: body });
      } else if (action === 'codes') {
        this.show({ kind: 'codes', codes: body.recoveryCodes });
      } else {
        this.finished(`iplweb.two-factor.done.${action}`);
      }
    }, (status, error) => {
      if (status === 404) {
        this.load(); // the key was removed in another window
      } else if (this.state().active) {
        this.askConfirmation(error);
      } else {
        this.error.set(errorKey(error));
      }
    });
  }

  finishApp(ticket: string): void {
    this.send(this.service.post$<{ recoveryCodes: string[] }>('totp/finish', { ticket, code: this.code.trim() }),
      (body) => this.added(body.recoveryCodes, 'app'),
      (_, error) => {
        this.code = '';
        this.error.set(errorKey(error));
        if (error !== 'invalid') {
          this.show({ kind: 'state' });
        }
      });
  }

  async finishKey(started: Started): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    let credential: string;
    try {
      credential = await this.service.createKey(started.publicKey);
    } catch (e) {
      // cancelled, timed out, or the account has this key already
      console.warn('security key:', e);
      this.error.set(`iplweb.two-factor.key.${e instanceof KeysUnsupportedError ? 'unsupported' : 'create-failed'}`);
      this.busy.set(false);
      return;
    }
    this.send(this.service.post$<{ recoveryCodes: string[] }>('keys/finish', { ticket: started.ticket, credential, name: this.keyName }),
      (body) => this.added(body.recoveryCodes, 'key'),
      (_, error) => {
        this.show({ kind: 'state' });
        this.error.set(error === 'invalid' ? 'iplweb.two-factor.key.create-failed' : errorKey(error));
      });
  }

  /** From the recovery codes back to the settings. */
  saved(): void {
    this.done.set(null);
    this.load();
  }

  date(value: string): Date {
    return new Date(value);
  }

  private added(codes: string[], kind: 'app' | 'key'): void {
    if (codes.length) {
      this.done.set(`iplweb.two-factor.done.${kind}`);
      this.show({ kind: 'codes', codes });
    } else {
      this.finished(`iplweb.two-factor.done.${kind}`);
    }
  }

  private finished(message: string): void {
    this.done.set(message);
    this.load();
  }

  private load(): void {
    this.service.state$().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (state) => {
        this.state.set(state);
        this.show({ kind: state?.enabled ? 'state' : 'unavailable' });
      },
      error: (e: unknown) => {
        console.error('two-factor login: state not read:', e);
        this.show({ kind: 'unavailable' });
      },
    });
  }

  /** While it is on: a fresh ticket for the security keys, with the reason the last answer was refused. */
  private askConfirmation(error: string | null): void {
    const state = this.state();
    const step: SecondStep = { ticket: null, methods: state.totp ? ['totp'] : [], publicKey: null, error };
    if (!state.active) {
      this.step.set(null);
    } else if (!state.keys.length) {
      this.step.set(step);
    } else {
      this.send(this.service.post$<Started>('confirm'),
        (body) => this.step.set({ ...step, ticket: body.ticket, publicKey: body.publicKey ?? null }),
        (_, problem) => this.step.set({ ...step, error: error ?? problem ?? 'failed' }));
    }
  }

  private send<T>(request: Observable<T>, next: (body: T) => void, refused: (status: number, error: string | null) => void): void {
    this.busy.set(true);
    this.error.set(null);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (body) => {
        this.busy.set(false);
        next(body);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const status = e instanceof HttpErrorResponse ? e.status : 0;
        if (status !== 422) {
          console.error('two-factor login:', e);
        }
        refused(status, status === 422 ? (e as HttpErrorResponse).error?.error ?? null : null);
      },
    });
  }

  private show(view: View): void {
    const first = this.view().kind === 'loading';
    this.step.set(null);
    this.view.set(view);
    if (!first) {
      // the view changed without a new page: tell screen readers where they are
      setTimeout(() => this.heading()?.nativeElement.focus());
    }
  }
}
