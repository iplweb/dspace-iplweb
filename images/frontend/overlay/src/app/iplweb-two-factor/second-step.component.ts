// dspace-iplweb two-factor login (docs/two-factor.md): the form for a code or
// a security key, used after the password and to confirm changes in the profile.
import {
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';

import {
  errorKey,
  SecondStep,
} from './two-factor.model';
import {
  KeysUnsupportedError,
  TwoFactorService,
} from './two-factor.service';

let instances = 0;

@Component({
  selector: 'ds-iplweb-second-step',
  templateUrl: './second-step.component.html',
  imports: [
    FormsModule,
    TranslateModule,
  ],
})
export class SecondStepComponent {
  private readonly service = inject(TwoFactorService);

  readonly step = input.required<SecondStep>();
  readonly busy = input(false);
  readonly submitLabel = input.required<string>();
  /** One of the two: the code, or the key's answer. */
  readonly answered = output<{ code?: string; assertion?: string }>();

  // the login form can be on a page twice (header menu and /login)
  readonly id = `two-factor-code-${++instances}`;
  code = '';
  readonly touching = signal(false);
  private readonly keyProblem = signal<string | null>(null);
  readonly error = computed(() => this.keyProblem() ?? (this.step().error ? errorKey(this.step().error) : null));

  get app(): boolean {
    return this.step().methods.includes('totp');
  }

  submit(): void {
    const code = this.code.trim();
    if (code && !this.busy()) {
      this.keyProblem.set(null);
      this.code = '';
      this.answered.emit({ code });
    }
  }

  async useKey(): Promise<void> {
    this.keyProblem.set(null);
    this.touching.set(true);
    try {
      const assertion = await this.service.useKey(this.step().publicKey);
      this.answered.emit({ assertion });
    } catch (e) {
      // cancelled, timed out, or a key of another account
      console.warn('security key:', e);
      this.keyProblem.set(`iplweb.two-factor.key.${e instanceof KeysUnsupportedError ? 'unsupported' : 'failed'}`);
    } finally {
      this.touching.set(false);
    }
  }
}
