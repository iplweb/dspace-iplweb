// dspace-iplweb file downloads report (docs/statistics-downloads.md): /statistics/downloads
// and an item's downloads over time, /statistics/downloads/items/<uuid>,
// added to upstream's statistics routes at build time
// (images/frontend/statistics-downloads/build.js).
import { Route } from '@angular/router';
import { i18nBreadcrumbResolver } from '@dspace/core/breadcrumbs/i18n-breadcrumb.resolver';
import { siteAdministratorGuard } from '@dspace/core/data/feature-authorization/feature-authorization-guard/site-administrator.guard';

import { DownloadsItemPageComponent } from './downloads-item-page.component';
import { DownloadsPageComponent } from './downloads-page.component';

export const DOWNLOADS_ROUTE: Route = {
  path: 'downloads',
  resolve: { breadcrumb: i18nBreadcrumbResolver },
  data: { title: 'iplweb.statistics-downloads.title', breadcrumbKey: 'iplweb.statistics-downloads' },
  component: DownloadsPageComponent,
  canActivate: [siteAdministratorGuard],
};

export const DOWNLOADS_ITEM_ROUTE: Route = {
  path: 'downloads/items/:id',
  resolve: { breadcrumb: i18nBreadcrumbResolver },
  data: { title: 'iplweb.statistics-downloads.item.title', breadcrumbKey: 'iplweb.statistics-downloads.item' },
  component: DownloadsItemPageComponent,
  canActivate: [siteAdministratorGuard],
};
