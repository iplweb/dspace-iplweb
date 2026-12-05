// dspace-iplweb: DSpace reads the CSS variables it uses in code (Bootstrap
// breakpoints, admin sidebar widths) into the store once, at start-up
// (AppComponent.storeCSSVariables). On client-rendered routes
// (ssr.excludePathPatterns: /browse, /search, /admin, ...) the theme stylesheet
// is still loading then, so the store gets none of them: the window width is
// classified without breakpoints (= desktop), so on a phone the header stays
// in desktop mode and the page is wider than the screen; the page does not
// make room for the collapsed admin sidebar either. Read them again whenever a
// stylesheet finishes loading, and once the breakpoints are known, report the
// window size again so that it is classified with them.
import { Store } from '@ngrx/store';

import { HostWindowResizeAction } from '../shared/host-window.actions';
import { CSSVariableService } from '../shared/sass-helper/css-variable.service';

export function refreshCssVariablesOnStylesheetLoad(doc: Document, css: CSSVariableService, store: Store): void {
  const win = doc.defaultView;
  let breakpointsKnown = false;
  const refresh = () => {
    const variables = css.getCSSVariablesFromStylesheets(doc);
    css.addCSSVariables(variables);
    if (!breakpointsKnown && win && variables.some(({ key }) => key === '--bs-md')) {
      breakpointsKnown = true;
      // the store only passes on a changed width: report a different one first
      store.dispatch(new HostWindowResizeAction(win.innerWidth + 1, win.innerHeight));
      store.dispatch(new HostWindowResizeAction(win.innerWidth, win.innerHeight));
    }
  };
  // load does not bubble: listen in the capture phase
  doc.addEventListener('load', (event) => {
    const target = event.target;
    if (target instanceof HTMLLinkElement && target.rel === 'stylesheet') {
      refresh();
    }
  }, true);
  if (doc.readyState === 'complete') {
    refresh();
  } else {
    win?.addEventListener('load', refresh, { once: true });
  }
}
