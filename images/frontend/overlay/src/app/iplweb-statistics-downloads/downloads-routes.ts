// dspace-iplweb file downloads report (docs/statistics-downloads.md): /statistics/downloads,
// added to upstream's statistics routes at build time
// (images/frontend/statistics-downloads/build.js), before items/:id.
import { Route } from '@angular/router';
import { i18nBreadcrumbResolver } from '@dspace/core/breadcrumbs/i18n-breadcrumb.resolver';
import { siteAdministratorGuard } from '@dspace/core/data/feature-authorization/feature-authorization-guard/site-administrator.guard';

import { DownloadsPageComponent } from './downloads-page.component';

export const DOWNLOADS_ROUTE: Route = {
  path: 'downloads',
  resolve: { breadcrumb: i18nBreadcrumbResolver },
  data: { title: 'iplweb.statistics-downloads.title', breadcrumbKey: 'iplweb.statistics-downloads' },
  component: DownloadsPageComponent,
  canActivate: [siteAdministratorGuard],
};
