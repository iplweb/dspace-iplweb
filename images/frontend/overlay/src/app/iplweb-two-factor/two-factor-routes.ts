// dspace-iplweb two-factor login (docs/two-factor.md): /profile/two-factor,
// added to upstream's profile routes (logged-in users only) at build time
// (images/frontend/two-factor/build.js).
import { Route } from '@angular/router';
import { i18nBreadcrumbResolver } from '@dspace/core/breadcrumbs/i18n-breadcrumb.resolver';

import { TwoFactorPageComponent } from './two-factor-page.component';

export const TWO_FACTOR_ROUTE: Route = {
  path: 'two-factor',
  component: TwoFactorPageComponent,
  resolve: { breadcrumb: i18nBreadcrumbResolver },
  data: { title: 'iplweb.two-factor.title', breadcrumbKey: 'iplweb.two-factor' },
};
