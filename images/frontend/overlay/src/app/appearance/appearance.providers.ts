// dspace-iplweb appearance: registered in app.config.ts at build time
// (images/frontend/appearance/build.js).
import {
  EnvironmentProviders,
  inject,
  provideAppInitializer,
} from '@angular/core';

import { AppearanceService } from './appearance.service';

export function provideAppearance(): EnvironmentProviders {
  return provideAppInitializer(() => {
    inject(AppearanceService).start();
  });
}
