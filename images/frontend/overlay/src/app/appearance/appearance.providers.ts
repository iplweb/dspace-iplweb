// dspace-iplweb appearance: registered in app.config.ts at build time
// (images/frontend/appearance/build.js).
import {
  DOCUMENT,
  isPlatformBrowser,
} from '@angular/common';
import {
  EnvironmentProviders,
  inject,
  PLATFORM_ID,
  provideAppInitializer,
} from '@angular/core';
import { Store } from '@ngrx/store';

import { CSSVariableService } from '../shared/sass-helper/css-variable.service';
import { AppearanceService } from './appearance.service';
import { refreshCssVariablesOnStylesheetLoad } from './css-variables';

export function provideAppearance(): EnvironmentProviders {
  return provideAppInitializer(() => {
    inject(AppearanceService).start();
    if (isPlatformBrowser(inject(PLATFORM_ID))) {
      refreshCssVariablesOnStylesheetLoad(inject(DOCUMENT), inject(CSSVariableService), inject(Store));
    }
  });
}
