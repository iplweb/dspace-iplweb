// dspace-iplweb file downloads report (docs/statistics-downloads.md): under the
// heading of the statistics pages, for site administrators only: "File
// downloads in a period" on those of the repository, a community or a
// collection (the report of that scope), "Downloads over time" on an item's
// (its own page). Placed in upstream's statistics page template at build
// time (images/frontend/statistics-downloads/build.js).
import { AsyncPipe } from '@angular/common';
import {
  Component,
  inject,
  Input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthorizationDataService } from '@dspace/core/data/feature-authorization/authorization-data.service';
import { FeatureID } from '@dspace/core/data/feature-authorization/feature-id';
import { DSpaceObject } from '@dspace/core/shared/dspace-object.model';
import { TranslateModule } from '@ngx-translate/core';
import { Observable } from 'rxjs';

import {
  DownloadsLink,
  linkTarget,
} from './downloads.model';

@Component({
  selector: 'ds-iplweb-downloads-link',
  template: `@if (link && (isAdmin$ | async)) {
  <p class="iplweb-downloads-link m-2">
    <a [routerLink]="link.path" [queryParams]="link.query">
      <i class="fas fa-file-download" aria-hidden="true"></i>
      {{ link.key | translate }}</a>
  </p>
}`,
  imports: [
    AsyncPipe,
    RouterLink,
    TranslateModule,
  ],
})
export class DownloadsLinkComponent {
  readonly isAdmin$: Observable<boolean> = inject(AuthorizationDataService).isAuthorized(FeatureID.AdministratorOf);
  link: DownloadsLink | null = null;

  @Input() set scope(dso: DSpaceObject | null | undefined) {
    const type = (dso as any)?.type;
    this.link = linkTarget(typeof type === 'string' ? type : type?.value, dso?.uuid);
  }
}
