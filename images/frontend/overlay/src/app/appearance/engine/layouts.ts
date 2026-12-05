// dspace-iplweb appearance: CSS of the layout variants, written against the
// DSpace 10.1 markup (dspace theme). Only the fragments of the selected
// variants are emitted (render.ts). Each fragment is scoped by an attribute on
// <html> (data-ap-*), which also lifts its specificity above the components'
// emulated-encapsulation selectors (#id[_ngcontent-x]).
//
// Selectors used here are the contract with upstream; after a DSpace upgrade,
// check them with the designer's preview (docs/appearance.md).

import { Theme } from './theme.model';

const MD = '(min-width: 768px)';
const LG = '(min-width: 992px)';

/**
 * The list of objects in an object list (not the lists in its page-size
 * drop-down), when it lists items and other objects; browse indexes of
 * values (subject, author) are BROWSE_VALUES.
 */
const OBJECT_UL = 'ul.list-unstyled[data-test="objects"]:not(:has(> li ds-browse-entry-list-element))';
/** Search and browse result lists (not the home page community list). */
const RESULT_LIST = `:is(ds-search-results, ds-browse-by) ds-object-list ${OBJECT_UL}`;
/** Values of a browse index (subjects, authors…): term + number of items. */
const BROWSE_VALUES = 'html[data-ap] ds-browse-by ds-object-list ul.list-unstyled[data-test="objects"]:has(> li ds-browse-entry-list-element)';
/** Public pages with a filter sidebar (not the workspace / admin search pages). */
const SIDEBAR_ROW = 'ds-page-with-sidebar:not(:is(ds-my-dspace-page, ds-admin-search-page, ds-admin-workflow-page) ds-page-with-sidebar) .row-with-sidebar';

const H = (v: string) => `html[data-ap-header="${v}"]`;

/** Cards made from list elements (search results, recent items, communities). */
export function cardsCss(list: string, scope: string, gallery: boolean): string {
  const li = `${scope} ${list} > li`;
  return `
${scope} ${list} {
  display: grid; grid-template-columns: repeat(var(--ap-cols), minmax(0, 1fr));
  gap: ${gallery ? '1rem' : '1.25rem'}; margin: 1rem 0; padding: 0;
}
@media (max-width: 991.98px) { ${scope} ${list} { --ap-cols: 2 !important; } }
@media (max-width: 479.98px) { ${scope} ${list} { --ap-cols: 1 !important; } }
${li} {
  margin: 0 !important; display: block !important; min-width: 0;
  background: var(--ap-card-bg); border: 1px solid var(--ap-card-border);
  border-radius: var(--bs-border-radius-lg); box-shadow: var(--ap-shadow);
  padding: ${gallery ? '0' : '1rem'}; overflow: hidden;
  transition: transform .15s ease, box-shadow .15s ease;
}
${li}:hover { transform: translateY(-2px); box-shadow: var(--ap-shadow-hover); }
${li} ds-listable-object-component-loader { display: block; padding: 0 !important; }
${li} .row { flex-direction: column; margin: 0; --bs-gutter-x: 0; }
${li} .row > [class*="col-"] { width: 100%; max-width: 100%; flex: 0 0 auto; margin-left: 0 !important; padding: 0; }
${li} .row > [class*="col-"]:first-child:has(ds-thumbnail) { margin-bottom: ${gallery ? '0' : '.75rem'}; }
${li} ds-thumbnail .thumbnail { max-width: none !important; }
${li} ds-thumbnail img, ${li} ds-thumbnail .thumbnail-placeholder {
  width: 100%; aspect-ratio: ${gallery ? '1 / 1' : '4 / 3'}; object-fit: cover; display: block;
  border-radius: ${gallery ? '0' : 'var(--bs-border-radius)'}; margin: 0;
}
${li} ds-thumbnail .thumbnail-placeholder { display: flex; align-items: center; justify-content: center; }
${li} .lead { font-size: 1.05rem; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
${li} .item-list-abstract { font-size: .875rem; }
${gallery ? `
${li} .row > [class*="col-"]:not(:has(ds-thumbnail)) { padding: .6rem .75rem .75rem; }
${li} .item-list-abstract, ${li} ds-badges, ${li} ds-type-badge { display: none !important; }
${li} .text-muted { font-size: .8rem; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
${li} .lead { font-size: .95rem; -webkit-line-clamp: 2; }
${li} ds-thumbnail img { transition: transform .4s ease; }
${li}:hover ds-thumbnail img { transform: scale(1.04); }
` : ''}`;
}

/** Variant CSS for the theme (concatenated by render.ts). */
export function layoutCss(theme: Theme): string {
  const parts: string[] = [];
  const { header, home, results, item, footer, shape } = theme;

  // ------------------------------------------------------------- header
  if (header.sticky && header.variant !== 'side' && header.variant !== 'bottom') {
    parts.push(`
html[data-ap-sticky] ds-header-navbar-wrapper { position: sticky; top: 0; z-index: 19; }
html[data-ap-sticky] #main-site-header { box-shadow: var(--ap-shadow); }`);
  }
  switch (header.variant) {
    case 'centered':
      parts.push(`
@media ${MD} {
  ${H('centered')} #main-site-header { height: auto !important; }
  ${H('centered')} #main-site-header-container { flex-direction: column !important; height: auto !important;
    position: relative; padding-top: 1.25rem; row-gap: .75rem !important; }
  ${H('centered')} #header-left { flex-direction: column !important; align-items: center !important; width: 100%;
    height: auto !important; row-gap: .75rem !important; }
  ${H('centered')} #header-left > a { margin: 0 auto !important; }
  ${H('centered')} #desktop-navbar { width: 100vw; align-self: center !important; justify-content: center;
    min-height: 3rem; background: var(--ap-nav-bg); border-top: 1px solid var(--ap-nav-border);
    --ds-navbar-bg: var(--ap-nav-bg); --ds-navbar-link-bg: var(--ap-nav-bg); --ds-navbar-link-bg-hover: var(--ap-nav-bg-hover);
    --ds-navbar-link-color: var(--ap-nav-text); --ds-navbar-link-color-hover: var(--ap-nav-text-hover); }
  ${H('centered')} #main-site-navigation { justify-content: center; }
  ${H('centered')} #header-right { position: absolute; top: 1rem; right: calc(var(--bs-gutter-x) * .5); height: auto !important; }
}`);
      break;
    case 'compact':
      parts.push(`
${H('compact')} #main-site-navigation { font-size: .925rem; }
${H('compact')} #main-site-navigation .ds-menu-item { padding: .25rem .5rem !important; }
${H('compact')} #main-site-header-container { column-gap: .75rem !important; }`);
      break;
    case 'side':
      parts.push(`
@media ${LG} {
  ${H('side')} .inner-wrapper { display: grid !important; grid-template-columns: var(--ap-side-width) minmax(0, 1fr);
    grid-template-rows: auto auto 1fr auto; grid-template-areas: "nav alert" "nav crumbs" "nav main" "nav footer"; }
  ${H('side')} .inner-wrapper > ds-system-wide-alert-banner { grid-area: alert; }
  ${H('side')} .inner-wrapper > ds-breadcrumbs { grid-area: crumbs; }
  ${H('side')} .inner-wrapper > main { grid-area: main; min-width: 0; }
  ${H('side')} .inner-wrapper > ds-footer { grid-area: footer; }
  ${H('side')} .inner-wrapper > ds-header-navbar-wrapper { grid-area: nav; position: sticky; top: 0; align-self: start;
    height: 100vh; z-index: 5; background: var(--ds-header-bg); border-right: 1px solid var(--ap-nav-border);
    box-shadow: var(--ap-shadow); }
  ${H('side')} #header-navbar-wrapper { border-bottom: 0 !important; height: 100%;
    border-right: var(--ds-header-navbar-border-bottom-height) solid var(--ds-header-navbar-border-bottom-color); }
  ${H('side')} #main-site-header { height: 100% !important; }
  ${H('side')} #main-site-header-container { flex-direction: column !important; align-items: stretch !important;
    justify-content: flex-start !important; height: 100% !important; max-width: none; padding: 1.75rem 1.25rem;
    row-gap: 1.5rem !important; }
  /* the menu scrolls, not the column: the header drop-downs (language, log in)
     at the bottom open upwards over the page instead of being cut off */
  ${H('side')} #header-left { flex-direction: column !important; align-items: flex-start !important; height: auto !important;
    flex: 0 1 auto !important; min-height: 0; overflow-y: auto; row-gap: 1.5rem !important; }
  ${H('side')} #header-logo { max-width: 100%; height: auto; max-height: var(--ds-header-logo-height); }
  ${H('side')} #desktop-navbar, ${H('side')} #main-site-navigation { width: 100%; flex-direction: column !important;
    align-items: stretch !important; height: auto !important; align-self: stretch !important; }
  ${H('side')} #main-site-navigation .ds-menu-item-wrapper, ${H('side')} #main-site-navigation .ds-menu-item,
  ${H('side')} #main-site-navigation .ds-menu-toggler-wrapper { height: auto !important; text-align: left !important;
    justify-content: flex-start; }
  ${H('side')} #main-site-navigation .ds-menu-item-wrapper { display: block !important; border-radius: var(--bs-border-radius); }
  ${H('side')} #main-site-navigation .ds-menu-item { padding: .55rem .75rem !important; }
  ${H('side')} #main-site-navigation .dropdown-menu { position: static !important; transform: none !important; box-shadow: none !important;
    border: 0 !important; padding: 0 0 0 .75rem !important; background: transparent !important; min-width: 0; }
  ${H('side')} #header-right { order: 2; margin: auto 0 0 !important; height: auto !important; flex-wrap: wrap !important;
    justify-content: flex-start !important; row-gap: .5rem; }
}`);
      break;
    case 'bottom':
      parts.push(`
${H('bottom')} ds-header-navbar-wrapper { position: fixed; left: 0; right: 0; bottom: 0; z-index: 19; }
${H('bottom')} .inner-wrapper { padding-bottom: calc(var(--ds-header-height) + var(--ds-header-navbar-border-bottom-height)); }
${H('bottom')} #header-navbar-wrapper { border-bottom: 0 !important;
  border-top: var(--ds-header-navbar-border-bottom-height) solid var(--ds-header-navbar-border-bottom-color); }
${H('bottom')} #main-site-header { box-shadow: 0 -6px 18px rgba(0, 0, 0, .12); }
${H('bottom')} #mobile-navbar-wrapper { top: auto !important; bottom: 100%; }
${H('bottom')} #main-site-navigation .nav-dropdown-menu { top: auto !important; bottom: 100%; border-radius: var(--bs-border-radius) var(--bs-border-radius) 0 0; }
${H('bottom')} ds-notifications-board .notifications-wrapper.bottom { bottom: calc(var(--ds-header-height) + 1rem); }`);
      break;
    case 'overlay':
      parts.push(`
@media ${MD} {
  ${H('overlay')}:has(ds-home-page) ds-header-navbar-wrapper { position: absolute; top: 0; left: 0; right: 0; z-index: 6; }
  ${H('overlay')}:has(ds-home-page) #header-navbar-wrapper { border-bottom: 0 !important; }
  ${H('overlay')}:has(ds-home-page) #main-site-header { background: linear-gradient(rgba(0, 0, 0, .6), rgba(0, 0, 0, 0)) !important;
    --ds-navbar-link-color: #fff; --ds-navbar-link-color-hover: #fff; --ds-header-icon-color: #fff; --ds-header-icon-color-hover: #fff; }
  ${H('overlay')}:has(ds-home-page) #main-site-navigation .ds-menu-item-wrapper:not(.dropdown-menu *) { background: transparent !important; }
  ${H('overlay')}:has(ds-home-page) #main-site-header #header-right :is(a, button, .btn, i):not(.dropdown-menu *) { color: #fff; }
  ${H('overlay')}:has(ds-home-page) ds-home-news .background-image-container { padding-top: calc(var(--ds-header-height) + 1.5rem); min-height: 62vh;
    display: flex; flex-direction: column; justify-content: flex-end; }
}`);
      break;
    default:
      break;
  }
  if (header.megaMenu && header.variant !== 'side' && header.variant !== 'bottom') {
    parts.push(`
@media ${MD} {
  html[data-ap-mega] #main-site-header { position: relative; }
  html[data-ap-mega] #desktop-navbar, html[data-ap-mega] #desktop-navbar .ds-menu-item-wrapper,
  html[data-ap-mega] #desktop-navbar .dropdown { position: static !important; }
  html[data-ap-mega] #desktop-navbar .nav-dropdown-menu { position: absolute !important; left: 0 !important; right: 0 !important;
    top: 100% !important; transform: none !important; z-index: 1000; border: 0 !important; border-radius: 0 !important;
    border-top: 3px solid var(--ap-accent) !important; box-shadow: 0 18px 30px rgba(0, 0, 0, .12) !important;
    background: var(--ap-nav-bg) !important; padding: 1.5rem max(1rem, calc((100% - var(--ap-cw)) / 2)) !important; }
  html[data-ap-mega] #desktop-navbar .nav-dropdown-menu > div { display: grid !important;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: .25rem 1.5rem; }
  html[data-ap-mega] #desktop-navbar .nav-dropdown-menu .ds-menu-item { font-size: 1.05rem; padding: .6rem .75rem !important;
    border-radius: var(--bs-border-radius); color: var(--ap-nav-text) !important; }
  html[data-ap-mega] #desktop-navbar .nav-dropdown-menu .ds-menu-item:hover { background: var(--ap-nav-bg-hover); color: var(--ap-nav-text-hover) !important; }
}`);
  }

  // ---------------------------------------------------------- home page
  const order = home.order;
  const sectionSel: Record<string, string> = {
    header: 'ds-home-page .home-header',
    banner: 'ds-home-page :is(ds-home-news, ds-home-coar)',
    search: 'ds-home-page ds-search-form',
    news: 'ds-home-page ds-iplweb-news-home',
    communities: 'ds-home-page ds-top-level-community-list',
    recent: 'ds-home-page ds-recent-item-list',
  };
  const homeRules = [
    // One flex column, the inner .container dissolved so every section can be ordered.
    'html[data-ap] ds-home-page > * { display: flex; flex-direction: column; }',
    'html[data-ap] ds-home-page > * > div.container:not(.home-header) { display: contents; }',
    `html[data-ap] ds-home-page > * > div.container:not(.home-header) > * { width: 100%; max-width: var(--ap-cw);
      margin-left: auto; margin-right: auto; padding-left: calc(var(--bs-gutter-x, 1.5rem) * .5);
      padding-right: calc(var(--bs-gutter-x, 1.5rem) * .5); }`,
    'html[data-ap] ds-home-page ds-suggestions-popup { order: 99; }',
  ];
  for (const [key, sel] of Object.entries(sectionSel)) {
    const i = order.indexOf(key as never);
    homeRules.push(i < 0 ? `html[data-ap] ${sel} { display: none !important; }` : `html[data-ap] ${sel} { order: ${i + 1}; }`);
  }
  parts.push(homeRules.join('\n'));
  if (order.indexOf('search') >= 0 && order.indexOf('banner') >= 0 && order.indexOf('search') < order.indexOf('banner')) {
    parts.push('html[data-ap] ds-home-page ds-search-form { margin-top: 1.5rem; margin-bottom: .5rem; }');
  }

  const banner = 'html[data-ap] ds-home-news .background-image-container';
  switch (home.banner) {
    case 'tall':
      parts.push(`${banner} { min-height: 70vh; display: flex; flex-direction: column; justify-content: center; }`);
      break;
    case 'split':
      parts.push(`
@media ${MD} {
  ${banner} { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); min-height: 420px; color: var(--ap-text);
    background: var(--ap-surface); }
  ${banner} > .container { max-width: none; margin: 0; padding: 3rem max(1.5rem, calc((100vw - var(--ap-cw)) / 2)) 3rem 3rem;
    background: transparent !important; text-shadow: none !important; display: flex; align-items: center; }
  ${banner} .container::before, ${banner} .container::after { display: none !important; }
  ${banner} .container { background: transparent !important; }
  ${banner} .home-news-content, ${banner} .home-news-content * { text-shadow: none !important; }
  ${banner} .home-news-content { margin: 0 !important; }
  ${banner} .home-news-content, ${banner} .home-news-content * { color: var(--ap-text); }
  ${banner} .home-news-content a { color: var(--ap-link) !important; }
  ${banner} > picture.background-image { position: relative; display: block; min-height: 100%; }
  ${banner} > picture.background-image > img { position: absolute !important; inset: 0; z-index: 0 !important; }
}`);
      break;
    case 'plain':
      parts.push(`
${banner} { background: var(--ap-banner-plain-bg); --ds-banner-text-background: transparent; }
${banner} > picture.background-image { display: none; }
${banner} > .container { background: transparent !important; text-shadow: none !important; }
${banner} > .container::before, ${banner} > .container::after { display: none !important; }
${banner} .home-news-content, ${banner} .home-news-content * { color: var(--ap-banner-plain-text); }
${banner} small.credits { display: none; }`);
      break;
    case 'none':
      parts.push('html[data-ap] ds-home-page ds-home-news { display: none !important; }');
      break;
    default:
      break;
  }
  if (home.search === 'large') {
    parts.push(`
html[data-ap] ds-home-page ds-search-form .input-group { box-shadow: var(--ap-shadow-hover); border-radius: var(--ap-btn-radius); }
html[data-ap] ds-home-page ds-search-form .form-control, html[data-ap] ds-home-page ds-search-form .btn {
  font-size: 1.25rem; padding-top: .9rem; padding-bottom: .9rem; }
html[data-ap] ds-home-page ds-search-form .btn { padding-left: 1.5rem; padding-right: 1.5rem; }`);
  }
  if (home.recent === 'cards') {
    parts.push('html[data-ap] ds-recent-item-list ul.list-unstyled { --ap-cols: 3; }');
    parts.push(cardsCss('ul.list-unstyled', 'html[data-ap] ds-recent-item-list', false));
  } else if (home.recent === 'scroller') {
    const ul = 'html[data-ap] ds-recent-item-list ul.list-unstyled';
    parts.push(`
${ul} { display: flex; gap: 1rem; overflow-x: auto; scroll-snap-type: x mandatory; padding: .25rem .25rem 1rem !important;
  scrollbar-width: thin; position: relative; }
/* position: the screen-reader texts (.sr-only, position: absolute) of the
   cards would otherwise escape the scroller and widen the page on phones */
${ul} > li { position: relative; }
${ul} > li { flex: 0 0 min(280px, 80%); scroll-snap-align: start; margin: 0 !important; background: var(--ap-card-bg);
  border: 1px solid var(--ap-card-border); border-radius: var(--bs-border-radius-lg); padding: 1rem; box-shadow: var(--ap-shadow); }
${ul} > li ds-listable-object-component-loader { padding: 0 !important; }
${ul} > li .row { flex-direction: column; margin: 0; --bs-gutter-x: 0; }
${ul} > li .row > [class*="col-"] { width: 100%; max-width: 100%; flex: 0 0 auto; margin-left: 0 !important; padding: 0; }
${ul} > li ds-thumbnail .thumbnail { max-width: none !important; }
${ul} > li ds-thumbnail img, ${ul} > li ds-thumbnail .thumbnail-placeholder { width: 100%; aspect-ratio: 4 / 3; object-fit: cover;
  margin-bottom: .75rem; border-radius: var(--bs-border-radius); }
${ul} > li .item-list-abstract { display: none; }
${ul} > li .lead { font-size: 1rem; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }`);
  }
  if (home.communities === 'cards') {
    const ul = 'html[data-ap] ds-top-level-community-list ds-object-list ul.list-unstyled';
    parts.push(`
${ul} { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: 1rem; }
${ul} > li { margin: 0 !important; background: var(--ap-card-bg); border: 1px solid var(--ap-card-border);
  border-left: 4px solid var(--ap-accent); border-radius: var(--bs-border-radius-lg); padding: 1rem 1.25rem; box-shadow: var(--ap-shadow); }
${ul} > li .lead { font-weight: 600; }`);
  }

  // ------------------------------------------------------- results pages
  parts.push(`html[data-ap] ${RESULT_LIST} { --ap-cols: ${results.columns}; }`);
  if (!results.thumbnails && results.layout !== 'gallery') {
    parts.push(`
html[data-ap] ${RESULT_LIST} > li .row > .col-3:has(ds-thumbnail) { display: none; }
html[data-ap] ${RESULT_LIST} > li .row > .col-9 { width: 100%; max-width: 100%; flex: 0 0 100%; margin-left: 0 !important; }`);
  }
  switch (results.layout) {
    case 'compact':
      parts.push(`
html[data-ap] ${RESULT_LIST} > li { margin: 0 !important; padding: .6rem 0; border-bottom: 1px solid var(--ap-card-border); }
html[data-ap] ${RESULT_LIST} > li .item-list-abstract { display: none; }
html[data-ap] ${RESULT_LIST} > li .lead { font-size: 1rem; font-weight: 600; }
html[data-ap] ${RESULT_LIST} > li .row > .col-3 { flex: 0 0 64px; width: 64px; max-width: 64px; }
html[data-ap] ${RESULT_LIST} > li .row > .col-3 + .col-9 { flex: 1 1 0; width: auto; max-width: none; }
html[data-ap] ${RESULT_LIST} > li ds-thumbnail img { max-height: 80px; object-fit: contain; }`);
      break;
    case 'cards':
      parts.push(cardsCss(OBJECT_UL, 'html[data-ap] :is(ds-search-results, ds-browse-by) ds-object-list', false));
      break;
    case 'gallery':
      parts.push(cardsCss(OBJECT_UL, 'html[data-ap] :is(ds-search-results, ds-browse-by) ds-object-list', true));
      break;
    default:
      break;
  }
  // Browse by subject, author…: an even list (term left, count right),
  // columns on wide screens, whatever the results layout.
  parts.push(`
${BROWSE_VALUES} { columns: 20rem 3; column-gap: 2.5rem; margin: .75rem 0 1.25rem; padding: 0; }
${BROWSE_VALUES} > li { display: block !important; break-inside: avoid; margin: 0 !important; padding: 0;
  border-bottom: 1px solid var(--ap-card-border); }
${BROWSE_VALUES} > li ds-listable-object-component-loader { display: block; padding: 0 !important; }
${BROWSE_VALUES} > li ds-browse-entry-list-element > .d-flex { align-items: baseline; column-gap: 1rem; padding: .5rem .5rem; }
${BROWSE_VALUES} > li:hover ds-browse-entry-list-element > .d-flex { background-color: var(--ap-surface); }
${BROWSE_VALUES} > li .lead { flex: 1 1 auto; min-width: 0; margin: 0; font-size: 1rem; line-height: 1.4; overflow-wrap: anywhere; }
${BROWSE_VALUES} > li .d-flex > span.pe-2:not(.badge) { display: none; }
${BROWSE_VALUES} > li .badge { flex: 0 0 auto; margin-left: auto; align-self: baseline !important; font-variant-numeric: tabular-nums; }`);
  switch (results.filters) {
    case 'right':
      parts.push(`@media ${MD} { html[data-ap] ${SIDEBAR_ROW} { flex-direction: row-reverse; } }`);
      break;
    case 'top':
      parts.push(`
@media ${MD} {
  html[data-ap] ${SIDEBAR_ROW} { flex-direction: column; }
  html[data-ap] ${SIDEBAR_ROW} > .sidebar-content { position: static; width: 100%; max-width: 100%; flex: 0 0 auto; margin-top: 0; padding-top: 0; }
  html[data-ap] ${SIDEBAR_ROW} > .sidebar-content + div, html[data-ap] ${SIDEBAR_ROW} > div:not(.sidebar-content) { width: 100%; max-width: 100%; flex: 0 0 auto; }
  /* search box first, then the filters, then the results */
  html[data-ap] ${SIDEBAR_ROW} > div:not(.sidebar-content), html[data-ap] ${SIDEBAR_ROW} > div:not(.sidebar-content) > .row { display: contents; }
  html[data-ap] ${SIDEBAR_ROW} > div:not(.sidebar-content) > .row > * { order: 2; width: 100%; }
  html[data-ap] ${SIDEBAR_ROW} > div:not(.sidebar-content) > .row > :has(> ds-search-form) { order: 0; }
  html[data-ap] ${SIDEBAR_ROW} > .sidebar-content { order: 1; margin-bottom: 1rem; }
  html[data-ap] ${SIDEBAR_ROW} ds-search-filters > * > div, html[data-ap] ${SIDEBAR_ROW} ds-search-filters > div:not(:has(> h3)) {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: .75rem; align-items: start; }
  html[data-ap] ${SIDEBAR_ROW} ds-search-filter .facet-filter { margin-bottom: 0 !important; }
  html[data-ap] ${SIDEBAR_ROW} #search-sidebar-content > .sidebar-content { display: flex; flex-direction: column; }
  html[data-ap] ${SIDEBAR_ROW} ds-search-settings { display: none; }
  html[data-ap] ${SIDEBAR_ROW} ds-view-mode-switch { float: right; }
}`);
      break;
    case 'hidden':
      parts.push(`
@media ${MD} {
  html[data-ap] ${SIDEBAR_ROW} > .sidebar-content { display: none !important; }
  html[data-ap] ${SIDEBAR_ROW} > div:not(.sidebar-content) { width: 100%; max-width: 100%; flex: 0 0 100%; }
}`);
      break;
    default:
      break;
  }

  // ------------------------------------------------------------ item page
  const row = 'html[data-ap] ds-item-page .item-page ds-listable-object-component-loader > * > .row';
  const left = `${row} > .col-md-4`;
  const right = `${row} > .col-md-7, ${row} > .col-md-8`;
  switch (item.layout) {
    case 'wide':
      parts.push(`
@media ${LG} { html[data-ap] ds-item-page > * > .container { max-width: min(1440px, 100%); } }
@media ${MD} {
  ${left} { flex: 0 0 33.333%; max-width: 33.333%; }
  ${right} { flex: 0 0 66.666%; max-width: 66.666%; }
}`);
      break;
    case 'reversed':
      parts.push(`
@media ${MD} {
  ${row} { flex-direction: row-reverse; }
  ${left} { flex: 0 0 33.333%; max-width: 33.333%; padding-left: 1.5rem; border-left: 1px solid var(--ap-card-border); }
  ${right} { flex: 0 0 66.666%; max-width: 66.666%; }
}`);
      break;
    case 'reading':
      parts.push(`
html[data-ap] ds-item-page > * > .container { max-width: min(860px, 100%); }
${left}, ${right} { flex: 0 0 100%; max-width: 100%; }
@media ${MD} {
  ${left} { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); column-gap: 2rem;
    border-bottom: 1px solid var(--ap-card-border); margin-bottom: 1.5rem; padding-bottom: 1rem; }
  ${left} > :has(ds-thumbnail) { grid-row: span 3; }
  ${left} > ds-item-page-file-section:not(:has(a)) { display: none; }
}
html[data-ap] ds-item-page .item-page { font-size: 1.05rem; line-height: 1.7; }`);
      break;
    case 'hero':
      parts.push(`
${left}, ${right} { flex: 0 0 100%; max-width: 100%; }
${left} > :has(ds-thumbnail) { display: block; background: var(--ap-hero-bg); box-shadow: 0 0 0 100vmax var(--ap-hero-bg);
  clip-path: inset(0 -100vmax); padding: 2rem 0; margin-bottom: 2rem; text-align: center; }
${left} > :has(ds-thumbnail) ds-thumbnail .thumbnail { max-width: none !important; margin: 0 auto; }
${left} > :has(ds-thumbnail) ds-thumbnail img { width: auto !important; max-width: 100%; max-height: 70vh; margin: 0 auto;
  box-shadow: 0 10px 40px rgba(0, 0, 0, .35); }
${left} > :has(ds-thumbnail) h2, ${left} > :has(ds-thumbnail) .simple-view-element-header { display: none; }
${left} > :has(ds-thumbnail .thumbnail-placeholder) { display: none; }
${left} > ds-item-page-file-section:not(:has(a)) { display: none; }
@media ${MD} {
  ${left} { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: 2rem; }
  ${left} > :has(ds-thumbnail) { grid-column: 1 / -1; }
}`);
      break;
    default:
      break;
  }

  // --------------------------------------------------------------- footer
  // :not(#ap-footer) adds id weight: the footer's own (encapsulated) styles
  // are more specific than a plain descendant selector.
  const f = 'html[data-ap] ds-footer footer:not(#ap-footer)';
  parts.push(`
${f} .bottom-footer { background-color: var(--ap-footer-bg); color: var(--ap-footer-text); }
${f} .bottom-footer :is(a, .btn, .btn-link, .text-white, p) { color: var(--ap-footer-text) !important; }
${f} .top-footer { background-color: var(--ap-top-footer-bg); color: var(--ap-top-footer-text); }`);
  switch (footer.variant) {
    case 'minimal':
      parts.push(`
${f} { background: transparent; }
${f} .bottom-footer { background: transparent; border-top: 1px solid var(--ap-card-border); padding: 1rem !important; font-size: .875rem; }
${f} .bottom-footer :is(a, .btn, .btn-link, .text-white, p) { color: var(--ap-muted) !important; }
${f} .top-footer { background: transparent; color: var(--ap-text); border-top: 1px solid var(--ap-card-border); }`);
      break;
    case 'centered':
      parts.push(`
${f} .top-footer, ${f} .bottom-footer { text-align: center; }
${f} .bottom-footer { flex-direction: column !important; padding: 1.5rem 1rem !important; row-gap: .5rem; }
${f} .bottom-footer .footer-info { flex-wrap: wrap; justify-content: center; }`);
      break;
    case 'dark':
    case 'light':
      parts.push(`
${f} .top-footer { background: var(--ap-footer-bg); color: var(--ap-footer-text); border-bottom: 1px solid var(--ap-footer-rule); }
${f} .top-footer a { color: var(--ap-footer-text); text-decoration: underline; }
${f} .bottom-footer { padding: 1rem !important; }`);
      break;
    default:
      break;
  }

  // ---------------------------------------------------------------- shape
  if (shape.shadow !== 'none') {
    parts.push(`
html[data-ap] :is(.card, .facet-filter, .dropdown-menu) { box-shadow: var(--ap-shadow); }
html[data-ap] .facet-filter { border: 1px solid var(--ap-card-border); }`);
  }
  if (theme.shape.density !== 'normal' && results.layout === 'list') {
    const m = theme.shape.density === 'compact' ? '.75rem' : '2rem';
    parts.push(`html[data-ap] ${RESULT_LIST} > li { margin-top: ${m} !important; margin-bottom: ${m} !important; }`);
  }
  return parts.join('\n');
}
