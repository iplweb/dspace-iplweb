// dspace-iplweb two-factor login (docs/two-factor.md): what the server said
// about the login under way. The auth interceptor reports every refused login
// here (images/frontend/two-factor/build.js), because DSpace's request cache
// drops the headers of an answer; the login form shows the second step from it.
import {
  Injectable,
  signal,
} from '@angular/core';

import {
  parseSecondStep,
  SecondStep,
} from './two-factor.model';

@Injectable({ providedIn: 'root' })
export class TwoFactorLoginState {
  /** The second step to show instead of the password form. */
  readonly step = signal<SecondStep | null>(null);
  /** Why the login has to start again (expired), shown over the password form. */
  readonly problem = signal<string | null>(null);

  /** A refused login: the header X-DSpace-Two-Factor, or null. */
  refused(header: string | null): void {
    const answer = parseSecondStep(header);
    const current = this.step();
    if (answer?.ticket) {
      this.step.set(answer);
    } else if (answer) {
      this.step.set(null);
      this.problem.set(answer.error ?? 'failed');
    } else if (current) {
      // not the server's decision about the step (no connection, CSRF token): it can be tried again
      this.step.set({ ...current, error: 'failed' });
    }
  }

  clear(): void {
    this.step.set(null);
  }
}
