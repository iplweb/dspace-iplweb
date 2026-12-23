// dspace-iplweb two-factor login (docs/two-factor.md): the card on the profile
// page. Nothing is shown when the site does not offer it (TWO_FACTOR_KEY not
// set, another backend) or while acting as another user.
import {
  isPlatformBrowser,
} from '@angular/common';
import {
  HttpErrorResponse,
} from '@angular/common/http';
import {
  Component,
  DestroyRef,
  inject,
  OnInit,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';

import { TwoFactorState } from './two-factor.model';
import { TwoFactorService } from './two-factor.service';

@Component({
  selector: 'ds-iplweb-two-factor-card',
  template: `
    @if (state(); as s) {
      <div class="card mb-4">
        <div class="card-header">{{ 'iplweb.two-factor.title' | translate }}</div>
        <div class="card-body">
          <p>{{ 'iplweb.two-factor.about' | translate }}</p>
          <p><strong>{{ (s.active ? 'iplweb.two-factor.on' : 'iplweb.two-factor.off') | translate }}</strong></p>
          <a class="btn btn-primary" routerLink="/profile/two-factor">{{ (s.active ? 'iplweb.two-factor.manage' : 'iplweb.two-factor.setup') | translate }}</a>
        </div>
      </div>
    }
  `,
  imports: [
    RouterLink,
    TranslateModule,
  ],
})
export class TwoFactorCardComponent implements OnInit {
  private readonly service = inject(TwoFactorService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly state = signal<TwoFactorState | null>(null);

  ngOnInit(): void {
    if (!this.browser) {
      return;
    }
    this.service.state$().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (s) => this.state.set(s?.enabled ? s : null),
      error: (e: unknown) => {
        if (!(e instanceof HttpErrorResponse && [403, 404].includes(e.status))) {
          console.error('two-factor login: state not read:', e);
        }
      },
    });
  }
}
