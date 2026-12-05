// dspace-iplweb news: /news (archive) and /news/<slug> (one item), registered
// in app-routes.ts at build time (images/frontend/news/build.js), which also
// gives them the "News" breadcrumb.
import { Route } from '@angular/router';

import { NewsItemComponent } from './news-item.component';
import { NewsListComponent } from './news-list.component';

export const ROUTES: Route[] = [
  {
    path: '',
    pathMatch: 'full',
    component: NewsListComponent,
  },
  {
    path: ':slug',
    component: NewsItemComponent,
  },
];
