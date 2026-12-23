// dspace-iplweb two-factor login (docs/two-factor.md): the button of the
// administrator's page of an account, for somebody who lost the phone and the
// recovery codes. Not for the own account: the profile asks for a confirmation.
import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  effect,
  inject,
  input,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { AuthService } from '@dspace/core/auth/auth.service';
import { EPerson } from '@dspace/core/eperson/models/eperson.model';
import { NotificationsService } from '@dspace/core/notification-system/notifications.service';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';
import {
  EMPTY,
  filter,
  switchMap,
  take,
} from 'rxjs';

import { ConfirmationModalComponent } from '../shared/confirmation-modal/confirmation-modal.component';
import { TwoFactorService } from './two-factor.service';

@Component({
  selector: 'ds-iplweb-two-factor-reset',
  template: `
    @if (active()) {
      <button type="button" class="btn btn-primary" data-action="two-factor-reset" (click)="reset()">
        <i class="fas fa-mobile-alt" aria-hidden="true"></i> {{ 'iplweb.two-factor.reset' | translate }}
      </button>
    }
  `,
  imports: [TranslateModule],
})
export class TwoFactorResetComponent {
  private readonly service = inject(TwoFactorService);
  private readonly auth = inject(AuthService);
  private readonly modal = inject(NgbModal);
  private readonly notifications = inject(NotificationsService);
  private readonly translate = inject(TranslateService);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly eperson = input.required<EPerson>();
  readonly active = signal(false);

  constructor() {
    effect((onCleanup) => {
      const { id } = this.eperson();
      this.active.set(false);
      if (!this.browser || !id) {
        return;
      }
      const sub = this.auth.getAuthenticatedUserIdFromStore().pipe(
        filter((own) => !!own),
        take(1),
        switchMap((own) => (own === id ? EMPTY : this.service.ofUser$(id))),
      ).subscribe({
        next: (answer) => this.active.set(answer?.active === true),
        error: (e: unknown) => {
          // 404: another backend; 403: while acting as another user
          if (!(e instanceof HttpErrorResponse && [403, 404].includes(e.status))) {
            console.error('two-factor login: state of the account not read:', e);
          }
        },
      });
      onCleanup(() => sub.unsubscribe());
    });
  }

  reset(): void {
    const { id, email } = this.eperson();
    const { componentInstance } = this.modal.open(ConfirmationModalComponent);
    componentInstance.name = email;
    componentInstance.headerLabel = 'iplweb.two-factor.reset.header';
    componentInstance.infoLabel = 'iplweb.two-factor.reset.info';
    componentInstance.cancelLabel = 'form.cancel';
    componentInstance.confirmLabel = 'iplweb.two-factor.reset';
    componentInstance.brandColor = 'danger';
    componentInstance.response.pipe(
      take(1),
      filter((confirmed: boolean) => confirmed),
      switchMap(() => this.service.post$(`users/${id}/reset`)),
    ).subscribe({
      next: () => {
        this.active.set(false);
        this.notifications.success(this.translate.instant('iplweb.two-factor.reset.done', { email }));
      },
      error: (e: unknown) => {
        console.error('two-factor login: not turned off:', e);
        this.notifications.error(this.translate.instant('iplweb.two-factor.reset.failed', { email }));
      },
    });
  }
}
