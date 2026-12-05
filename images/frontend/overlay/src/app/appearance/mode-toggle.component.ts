// dspace-iplweb appearance: the visitors' light/dark switch in the header,
// next to the language and user menus (added to the header templates at
// build time, images/frontend/appearance/build.js).
//
// Always rendered, shown by CSS only when the theme allows it
// (<html data-ap-toggle>), so server and browser render the same markup; the
// icon follows <html data-bs-theme>, which the inline script may change
// before Angular starts.
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';

import { AppearanceService } from './appearance.service';

@Component({
  selector: 'ds-appearance-mode-toggle',
  template: `
    <button type="button" class="ap-mode-toggle btn btn-link px-0" (click)="toggle()"
      [attr.aria-pressed]="dark()" [attr.aria-label]="'appearance.toggle.label' | translate"
      [title]="(dark() ? 'appearance.toggle.to-light' : 'appearance.toggle.to-dark') | translate"
      data-test="appearance-mode-toggle">
      <i class="fas fa-moon fa-lg fa-fw ap-icon-moon" aria-hidden="true"></i>
      <i class="fas fa-sun fa-lg fa-fw ap-icon-sun" aria-hidden="true"></i>
    </button>
  `,
  styles: [`
    :host { display: none; }
    :host-context(html[data-ap-toggle]) { display: block; }
    .ap-mode-toggle { color: var(--ds-header-icon-color); line-height: 1; }
    .ap-mode-toggle:hover, .ap-mode-toggle:focus-visible { color: var(--ds-header-icon-color-hover); }
    .ap-icon-sun { display: none; }
    :host-context(html[data-bs-theme="dark"]) .ap-icon-sun { display: inline-block; }
    :host-context(html[data-bs-theme="dark"]) .ap-icon-moon { display: none; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule],
})
export class AppearanceModeToggleComponent {
  private readonly appearance = inject(AppearanceService);
  readonly dark = computed(() => this.appearance.mode() === 'dark');

  toggle(): void {
    this.appearance.toggleMode();
  }
}
