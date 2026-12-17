// dspace-iplweb file downloads report (docs/statistics-downloads.md): "File downloads"
// in the administrator menu, after "Reports" (registered in app.menus.ts at
// build time, images/frontend/statistics-downloads/build.js).
import { Injectable } from '@angular/core';
import { AuthorizationDataService } from '@dspace/core/data/feature-authorization/authorization-data.service';
import { FeatureID } from '@dspace/core/data/feature-authorization/feature-id';
import {
  map,
  Observable,
} from 'rxjs';

import { MenuItemType } from '../shared/menu/menu-item-type.model';
import {
  AbstractMenuProvider,
  PartialMenuSection,
} from '../shared/menu/menu-provider.model';

@Injectable()
export class StatisticsDownloadsMenuProvider extends AbstractMenuProvider {
  constructor(
    protected authorizationService: AuthorizationDataService,
  ) {
    super();
  }

  public getSections(): Observable<PartialMenuSection[]> {
    return this.authorizationService.isAuthorized(FeatureID.AdministratorOf).pipe(
      map((isSiteAdmin) => [
        {
          // a fixed id: the menu store keeps one section per id
          id: 'iplweb_statistics_downloads',
          visible: isSiteAdmin,
          model: {
            type: MenuItemType.LINK,
            text: 'menu.section.iplweb-statistics-downloads',
            link: '/statistics/downloads',
          },
          icon: 'file-download',
        },
      ] as PartialMenuSection[]),
    );
  }
}
