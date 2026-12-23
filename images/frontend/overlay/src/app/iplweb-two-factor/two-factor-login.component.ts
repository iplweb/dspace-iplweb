// dspace-iplweb two-factor login (docs/two-factor.md): the second step in the
// login form, in place of the e-mail and password (images/frontend/two-factor/build.js
// puts it into upstream's password form). After it the login goes on as
// upstream's: the token, the redirect to the page the user came from.
import {
  Component,
  inject,
  OnDestroy,
  signal,
} from '@angular/core';
import {
  AuthenticationSuccessAction,
  ResetAuthenticationMessagesAction,
} from '@dspace/core/auth/auth.actions';
import { CoreState } from '@dspace/core/core-state.model';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';

import { SecondStepComponent } from './second-step.component';
import { TwoFactorService } from './two-factor.service';
import { TwoFactorLoginState } from './two-factor-login.state';

@Component({
  selector: 'ds-iplweb-two-factor-login',
  template: `
    @if (state.step(); as step) {
      <h2 class="h4">{{ 'iplweb.two-factor.login.title' | translate }}</h2>
      <ds-iplweb-second-step [step]="step" [busy]="busy()" submitLabel="login.form.submit" (answered)="send($event)"></ds-iplweb-second-step>
      <button type="button" class="btn btn-link w-100 mt-2" (click)="restart()">{{ 'iplweb.two-factor.login.restart' | translate }}</button>
    }
  `,
  imports: [
    SecondStepComponent,
    TranslateModule,
  ],
})
export class TwoFactorLoginComponent implements OnDestroy {
  readonly state = inject(TwoFactorLoginState);
  private readonly service = inject(TwoFactorService);
  private readonly store = inject<Store<CoreState>>(Store);
  readonly busy = signal(false);

  send(answer: { code?: string; assertion?: string }): void {
    this.busy.set(true);
    this.service.login$(this.state.step().ticket, answer).subscribe({
      next: (status) => {
        this.busy.set(false);
        if (status?.authenticated) {
          this.store.dispatch(new AuthenticationSuccessAction(status.token));
        } else if (!this.state.step()) {
          this.resetMessages(); // back to the password form, which shows state.problem
        }
      },
      error: (e: unknown) => {
        console.error('two-factor login:', e);
        this.busy.set(false);
        this.state.refused(null);
      },
    });
  }

  restart(): void {
    this.state.clear();
    this.resetMessages();
  }

  /** The step belongs to this visit of the form: leaving it means starting with the password. */
  ngOnDestroy(): void {
    this.state.clear();
  }

  /** "Wrong password", which upstream set because the first request answered 401. */
  private resetMessages(): void {
    this.store.dispatch(new ResetAuthenticationMessagesAction());
  }
}
