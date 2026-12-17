// dspace-iplweb file downloads report (docs/statistics-downloads.md): "File downloads
// in a period" under the heading of the statistics pages of the repository,
// a community or a collection (the report of that scope), for site
// administrators only. Not on item pages: the report's scope is a community
// or a collection. Placed in upstream's statistics page template at build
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

import { linkQuery } from './downloads.model';

@Component({
  selector: 'ds-iplweb-downloads-link',
  template: `@if (query && (isAdmin$ | async)) {
  <p class="iplweb-downloads-link m-2">
    <a routerLink="/statistics/downloads" [queryParams]="query">
      <i class="fas fa-file-download" aria-hidden="true"></i>
      {{ 'iplweb.statistics-downloads.link' | translate }}</a>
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
  query: Record<string, string> | null = null;

  @Input() set scope(dso: DSpaceObject | null | undefined) {
    const type = (dso as any)?.type;
    this.query = linkQuery(typeof type === 'string' ? type : type?.value, dso?.uuid);
  }
}
