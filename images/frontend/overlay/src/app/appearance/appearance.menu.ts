// dspace-iplweb appearance: "Appearance" entry of the administrator menu,
// next to "Site texts" (registered in app.menus.ts at build time).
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
export class AppearanceMenuProvider extends AbstractMenuProvider {
  constructor(
    protected authorizationService: AuthorizationDataService,
  ) {
    super();
  }

  public getSections(): Observable<PartialMenuSection[]> {
    return this.authorizationService.isAuthorized(FeatureID.AdministratorOf).pipe(
      map((isSiteAdmin) => [
        {
          // a fixed id: the menu store keeps one section per id, so the entry
          // cannot show twice even if the provider is registered twice
          id: 'appearance',
          visible: isSiteAdmin,
          model: {
            type: MenuItemType.LINK,
            text: 'menu.section.appearance',
            link: '/admin/appearance',
          },
          icon: 'palette',
        },
      ] as PartialMenuSection[]),
    );
  }
}
