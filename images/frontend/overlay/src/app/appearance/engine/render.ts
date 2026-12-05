// dspace-iplweb appearance: theme document → CSS, <html> attributes and font
// stylesheets. Pure function, used on the server (SSR), in the browser and in
// the designer's preview; unit tested in images/frontend/appearance/test/.

import {
  away,
  contrast,
  darken,
  isDark,
  lighten,
  mix,
  rgbTriplet,
  shade,
  readableHsl,
  readableOnAll,
  solidFill,
  textOn,
  withAlpha,
} from './color';
import {
  fontStack,
  fontStylesheet,
} from './fonts';
import {
  adminColors,
  adminContrastPairs,
  adminCss,
} from './admin';
import { layoutCss } from './layouts';
import {
  defaultScheme,
  flatten,
  otherMode,
  schemeColors,
} from './palette';
import { checkCustomCss } from './sanitize';
import {
  Mode,
  Theme,
  ThemeColors,
} from './theme.model';

export interface RenderedTheme {
  css: string;
  /** attributes to set on <html> (data-ap-*, data-bs-theme) */
  attrs: Record<string, string>;
  /** stylesheets to link, relative to the base href */
  fontLinks: string[];
  /** problems found while rendering (custom CSS rejected, poor contrast) */
  warnings: string[];
}

/** Every attribute the engine may set, so a re-render can remove stale ones. */
export const THEME_ATTRS = ['data-ap', 'data-ap-header', 'data-ap-sticky', 'data-ap-mega', 'data-ap-banner',
  'data-ap-results', 'data-ap-filters', 'data-ap-item', 'data-ap-footer', 'data-ap-width', 'data-bs-theme',
  'data-ap-scheme', 'data-ap-toggle'];

const WIDTH_MAX: Record<Theme['layout']['width'], string[]> = {
  // container max-width at sm, md, lg, xl, xxl (Bootstrap: 540 720 960 1140 1320)
  narrow: ['540px', '720px', '860px', '860px', '860px'],
  standard: ['540px', '720px', '960px', '1140px', '1320px'],
  wide: ['540px', '720px', '960px', '1280px', '1520px'],
  full: ['100%', '100%', '100%', '100%', '100%'],
};
const BREAKPOINTS = ['576px', '768px', '992px', '1200px', '1400px'];

function containerCss(width: Theme['layout']['width']): string {
  const max = WIDTH_MAX[width];
  const containers = '.container, .container-sm, .container-md, .container-lg, .container-xl, .container-xxl';
  const out: string[] = ['html:root { --ap-cw: 100%; }'];
  BREAKPOINTS.forEach((bp, i) => {
    const rule = width === 'standard' ? '' : `html[data-ap] :is(${containers}) { max-width: ${max[i]}; }`;
    out.push(`@media (min-width: ${bp}) { html:root { --ap-cw: ${max[i] === '100%' ? '100%' : max[i]}; } ${rule} }`);
  });
  if (width === 'full') {
    out.push(`@media (min-width: 576px) { html[data-ap] :is(${containers}) { padding-left: clamp(1rem, 3vw, 3rem); padding-right: clamp(1rem, 3vw, 3rem); } }`);
  }
  return out.join('\n');
}

function btnVars(ap: string, name: string, bg: string, ink: string): string {
  const fg = textOn(bg);
  const [, [, , hover], [, , active]] = buttonStates(bg);
  return `${ap} .btn-${name} {
  --bs-btn-color: ${fg}; --bs-btn-bg: ${bg}; --bs-btn-border-color: ${bg};
  --bs-btn-hover-color: ${textOn(hover)}; --bs-btn-hover-bg: ${hover}; --bs-btn-hover-border-color: ${shade(bg, 0.2)};
  --bs-btn-focus-shadow-rgb: ${rgbTriplet(bg)};
  --bs-btn-active-color: ${textOn(active)}; --bs-btn-active-bg: ${active}; --bs-btn-active-border-color: ${shade(bg, 0.25)};
  --bs-btn-disabled-color: ${fg}; --bs-btn-disabled-bg: ${bg}; --bs-btn-disabled-border-color: ${bg};
}
${ap} .btn-outline-${name} {
  --bs-btn-color: ${ink}; --bs-btn-border-color: ${bg};
  --bs-btn-hover-color: ${fg}; --bs-btn-hover-bg: ${bg}; --bs-btn-hover-border-color: ${bg};
  --bs-btn-focus-shadow-rgb: ${rgbTriplet(bg)};
  --bs-btn-active-color: ${fg}; --bs-btn-active-bg: ${bg}; --bs-btn-active-border-color: ${bg};
  --bs-btn-disabled-color: ${ink}; --bs-btn-disabled-border-color: ${bg};
}`;
}

/** Colours of one mode derived from the palette: what the CSS paints. */
interface ModeColors {
  dark: boolean;
  secondary: string;
  cardBg: string;
  navBorder: string;
  topFooterBg: string;
  topFooterText: string;
  footerBg: string;
  footerText: string;
  bannerFlat: string;
  newsLink: string;
  navHover: string;
  inputBg: string;
  stripe: string;
  tableHover: string;
  tableActive: string;
  /** the primary colour where it is a background under text */
  fill: string;
  /** --bs-info (badges) */
  info: string;
  /** --bs-dark (badges, utility backgrounds) */
  darkFill: string;
  code: string;
  linkHover: string;
  /** the primary and info colours as text (outline buttons, .text-primary) */
  primaryInk: string;
  infoInk: string;
  navHoverBg: string;
  navTextHover: string;
  navHeading: string;
}

function modeColors(theme: Theme, c: ThemeColors, mode: Mode): ModeColors {
  const dark = mode === 'dark';
  const topFooterBg = theme.footer.variant === 'light' ? c.surface : (dark ? lighten(c.surface, 0.04) : darken(c.surface, 0.04));
  const bannerFlat = flatten(c.bannerOverlay, '#000000');
  const fill = solidFill(c.primary);
  const cardBg = dark ? lighten(c.background, 0.05) : c.background;
  const navHoverBg = shade(c.navBg, 0.06);
  return {
    dark,
    secondary: solidFill(mix(c.muted, c.text, 0.3)),
    cardBg,
    navBorder: withAlpha(c.navText, 0.15),
    topFooterBg,
    topFooterText: textOn(topFooterBg, c.text, '#f1f3f5'),
    footerBg: theme.footer.variant === 'light' ? c.surface
      : theme.footer.variant === 'dark' && !isDark(c.footerBg) ? darken(c.footerBg, 0.6) : c.footerBg,
    footerText: theme.footer.variant === 'light' ? c.text
      : theme.footer.variant === 'dark' && !isDark(c.footerBg) ? '#f1f3f5' : c.footerText,
    bannerFlat,
    newsLink: bannerLink(c.accent, bannerFlat),
    // hover colours never read worse than the colour they replace (up to 7:1)
    navHover: contrast(c.accent, c.headerBg) >= Math.min(7, contrast(c.headerText, c.headerBg)) ? c.accent
      : away(c.headerText, c.headerBg, 0.25),
    inputBg: dark ? lighten(c.background, 0.06) : c.background,
    stripe: withAlpha(c.text, dark ? 0.06 : 0.04),
    tableHover: withAlpha(c.primary, dark ? 0.14 : 0.07),
    tableActive: withAlpha(c.primary, 0.12),
    fill,
    info: solidFill(c.link),
    // Bootstrap's "dark": .text-dark (facet titles) and .bg-dark; the text colour reads as both in light mode
    darkFill: dark ? lighten(c.background, 0.12) : c.text,
    code: dark ? readableHsl(lighten(c.accent, 0.2), c.background) : c.text,
    linkHover: away(c.link, c.background, 0.18),
    primaryInk: readableOnAll(fill, [c.background, c.surface, cardBg]),
    infoInk: readableOnAll(solidFill(c.link), [c.background, c.surface, cardBg]),
    navHoverBg,
    navTextHover: readableHsl(c.navText, navHoverBg),
    navHeading: readableHsl(mix(c.navText, c.navBg, 0.3), c.navBg),
  };
}

/** Links on the banner box: the accent when it reads like body text (up to 7:1), else a readable shade of it. */
function bannerLink(accent: string, box: string): string {
  const own = readableHsl(accent, box, 7);
  return contrast(own, box) >= 4.5 ? own : textOn(box, darken(accent, 0.6), lighten(accent, 0.7));
}

/** A text (or icon) colour on the background it is painted on, and the ratio it needs. */
export interface ContrastPair {
  what: string;
  fg: string;
  bg: string;
  /** WCAG AA: 4.5 for text, 3 for icons and other non-text parts */
  min: number;
  ratio: number;
}

/** A button's resting, hover and active text/background, as btnVars writes them. */
function buttonStates(bg: string): [string, string, string][] {
  // away from the text colour, so hover and active read at least as well
  const fg = textOn(bg);
  const hover = away(bg, fg, 0.15);
  const active = away(bg, fg, 0.22);
  return [['', textOn(bg), bg], [' (hover)', textOn(hover), hover], [' (active)', textOn(active), active]];
}

/**
 * Every text/background pair the colour CSS of one mode produces (page,
 * header, menus, footer, banner, buttons, badges, tables, forms, cards,
 * breadcrumbs, pagination). The renderer warns about each one below its
 * ratio and the tests require none to be. Alpha backgrounds are flattened on
 * what is under them. Not listed: disabled controls (exempt in WCAG, Bootstrap
 * fades them), text over banner photos, Bootstrap's own alert colours.
 */
export function contrastPairs(theme: Theme, mode: Mode): ContrastPair[] {
  const c = schemeColors(theme, mode);
  const d = modeColors(theme, c, mode);
  const out: ContrastPair[] = [];
  const add = (what: string, fg: string, bg: string, min = 4.5, under = c.background) => {
    const flat = flatten(bg, under);
    out.push({ what, fg, bg: flat, min, ratio: contrast(flatten(fg, flat), flat) });
  };
  const minimal = theme.footer.variant === 'minimal';
  const banded = theme.footer.variant === 'dark' || theme.footer.variant === 'light';

  add('text', c.text, c.background);
  add('muted text', c.muted, c.background);
  add('links', c.link, c.background);
  add('links (hover)', d.linkHover, c.background);
  add('primary colour as UI accent (checkboxes, slider, outlines)', c.primary, c.background, 3);
  add('text on surfaces (facets, table head, breadcrumbs, input addons)', c.text, c.surface);
  add('links on surfaces (breadcrumbs)', c.link, c.surface);
  add('muted text on surfaces', c.muted, c.surface);
  add('card text', c.text, d.cardBg);
  add('card links', c.link, d.cardBg);
  add('card muted text', c.muted, d.cardBg);
  add('table stripes', c.text, d.stripe);
  add('table rows (hover)', c.text, d.tableHover);
  add('table rows (active)', c.text, d.tableActive);
  add('form fields', c.text, d.inputBg);
  add('form placeholders', c.muted, d.inputBg);
  add('header text', c.headerText, c.headerBg);
  add('header links (hover)', d.navHover, c.headerBg);
  add('menu text', c.navText, c.navBg);
  add('menu text (hover)', d.navTextHover, d.navHoverBg, 4.5, c.navBg);
  add('menu headings, e-mail in the user menu', d.navHeading, c.navBg);
  if (minimal) {
    add('footer text', c.muted, c.background);
    add('top footer text', c.text, c.background);
  } else {
    add('footer text', d.footerText, d.footerBg);
    add('top footer text', banded ? d.footerText : d.topFooterText, banded ? d.footerBg : d.topFooterBg);
  }
  add('banner text', c.bannerText, d.bannerFlat);
  add('banner links', d.newsLink, d.bannerFlat);
  add('plain banner text', textOn(d.fill), d.fill);
  add('split banner text', c.text, c.surface);
  add('pagination', c.link, c.background);
  add('pagination (hover)', d.linkHover, c.surface);
  add('pagination (current page)', textOn(d.fill), d.fill);
  for (const [state, fg, bg] of buttonStates(d.fill)) add(`primary buttons${state}`, fg, bg);
  for (const [state, fg, bg] of buttonStates(d.secondary)) add(`secondary buttons${state}`, fg, bg);
  add('outline buttons', d.primaryInk, c.background);
  add('outline buttons on cards', d.primaryInk, d.cardBg);
  add('outline secondary buttons', readableOnAll(d.secondary, [c.background, d.cardBg]), c.background);
  add('selected menu, list and tab items', textOn(d.fill), d.fill);
  add('badges (primary)', textOn(d.fill), d.fill);
  add('badges (info)', textOn(d.info), d.info);
  add('badges (secondary)', textOn(d.secondary), d.secondary);
  add('badges (dark)', textOn(d.darkFill), d.darkFill);
  if (!d.dark) {
    add('text-dark (facet titles) on surfaces', d.darkFill, c.surface);
  }
  add('text-info', d.infoInk, c.background);
  add('text-primary', d.primaryInk, c.background);
  add('text-primary on surfaces', d.primaryInk, c.surface);
  add('text-secondary', d.secondary, c.background);
  add('text-secondary on surfaces', d.secondary, c.surface);
  add('accordion (open)', c.text, c.surface);
  // quick search dialog (iplweb-quick-search): page background, the active
  // result on --bs-tertiary-bg (surface), bold+underlined matches in the text colour
  add('quick search results', c.text, c.background);
  add('quick search details and group titles', c.muted, c.background);
  add('quick search active result', c.text, c.surface);
  add('quick search active result details', c.muted, c.surface);
  add('quick search "all results" link (active)', c.link, c.surface);
  add('quick search active result marker (link colour)', c.link, c.surface, 3);
  add('light/dark switch icon', c.headerText, c.headerBg, 3);
  for (const [what, fg, bg, min] of adminContrastPairs(adminColors(theme, c, mode))) add(what, fg, bg, min);
  if (d.dark) {
    add('light buttons', c.text, c.surface);
    add('light buttons (hover)', c.text, lighten(c.surface, 0.08));
    add('outline dark buttons (hover)', c.background, c.text);
    add('code', d.code, c.background);
  }
  return out;
}

/** Theme colours of one mode as CSS: variables and colour rules, scoped to <html data-bs-theme="mode">. */
function colorCss(theme: Theme, c: ThemeColors, mode: Mode, label: string, warnings: string[]): string {
  const dark = mode === 'dark';
  // :where() keeps the specificity the rules had before the light/dark switch.
  const scope = `:where([data-bs-theme="${mode}"])`;
  const root = `html:root${scope}`;
  const ap = `html[data-ap]${scope}`;
  const d = modeColors(theme, c, mode);
  const { secondary, cardBg, navBorder, topFooterBg, footerBg, footerText, newsLink, navHover, inputBg, stripe, fill, info } = d;

  for (const p of contrastPairs(theme, mode)) {
    if (p.ratio < p.min) {
      warnings.push(`${label}low contrast (${p.ratio.toFixed(1)}:1, needs ${p.min}:1) for ${p.what}`);
    }
  }

  const vars: Record<string, string> = {
    // our own
    '--ap-primary': c.primary,
    '--ap-accent': c.accent,
    '--ap-link': c.link,
    '--ap-text': c.text,
    '--ap-muted': c.muted,
    '--ap-surface': c.surface,
    '--ap-card-bg': cardBg,
    '--ap-card-border': c.border,
    '--ap-nav-bg': c.navBg,
    '--ap-nav-bg-hover': d.navHoverBg,
    '--ap-nav-text-hover': d.navTextHover,
    '--ap-nav-text': c.navText,
    '--ap-nav-border': navBorder,
    '--ap-footer-bg': footerBg,
    '--ap-footer-text': footerText,
    '--ap-footer-rule': withAlpha(footerText, 0.15),
    '--ap-top-footer-bg': topFooterBg,
    '--ap-top-footer-text': d.topFooterText,
    '--ap-hero-bg': dark ? darken(c.background, 0.35) : mix(c.surface, c.text, 0.88),
    '--ap-banner-plain-bg': fill,
    '--ap-banner-plain-text': textOn(fill),
    '--ap-toggle-icon': c.headerText,
    // Bootstrap 5.3
    '--bs-primary': fill,
    '--bs-primary-rgb': rgbTriplet(fill),
    '--bs-secondary': secondary,
    '--bs-secondary-rgb': rgbTriplet(secondary),
    '--bs-info': info,
    '--bs-info-rgb': rgbTriplet(info),
    '--bs-dark': d.darkFill,
    '--bs-dark-rgb': rgbTriplet(d.darkFill),
    '--bs-light': c.surface,
    '--bs-light-rgb': rgbTriplet(c.surface),
    '--bs-body-bg': c.background,
    '--bs-body-bg-rgb': rgbTriplet(c.background),
    '--bs-body-color': c.text,
    '--bs-body-color-rgb': rgbTriplet(c.text),
    '--bs-emphasis-color': dark ? '#ffffff' : '#000000',
    '--bs-emphasis-color-rgb': dark ? '255, 255, 255' : '0, 0, 0',
    '--bs-secondary-color': c.muted,
    '--bs-secondary-bg': c.surface,
    '--bs-tertiary-bg': c.surface,
    '--bs-tertiary-color': c.muted,
    '--bs-heading-color': 'inherit',
    '--bs-link-color': c.link,
    '--bs-link-color-rgb': rgbTriplet(c.link),
    '--bs-link-hover-color': d.linkHover,
    '--bs-link-hover-color-rgb': rgbTriplet(d.linkHover),
    '--bs-border-color': c.border,
    '--bs-border-color-translucent': withAlpha(c.text, 0.15),
    '--bs-focus-ring-color': withAlpha(c.primary, 0.3),
    // DSpace
    '--ds-header-bg': c.headerBg,
    '--ds-header-icon-color': c.headerText,
    '--ds-header-icon-color-hover': navHover,
    '--ds-header-navbar-border-bottom-color': c.accent,
    '--ds-navbar-bg': c.headerBg,
    '--ds-navbar-link-bg': c.headerBg,
    '--ds-navbar-link-bg-hover': c.headerBg,
    '--ds-navbar-link-color': c.headerText,
    '--ds-navbar-link-color-hover': navHover,
    '--ds-expandable-navbar-bg': c.navBg,
    '--ds-expandable-navbar-link-bg': c.navBg,
    '--ds-expandable-navbar-link-bg-hover': d.navHoverBg,
    '--ds-expandable-navbar-link-color': c.navText,
    '--ds-expandable-navbar-link-color-hover': d.navTextHover,
    '--ds-user-menu-bg': c.navBg,
    '--ds-user-menu-dropdown-link-bg': c.navBg,
    '--ds-user-menu-dropdown-link-bg-hover': d.navHoverBg,
    '--ds-user-menu-dropdown-link-color': c.navText,
    '--ds-user-menu-dropdown-link-color-hover': d.navTextHover,
    '--ds-user-menu-username-color': c.navText,
    // upstream: --bs-secondary-color, unreadable on a dark menu
    '--ds-user-menu-email-color': d.navHeading,
    '--ds-footer-bg': footerBg,
    '--ds-top-footer-bg': topFooterBg,
    '--ds-footer-border': `1px solid ${c.border}`,
    '--ds-breadcrumb-bg': c.surface,
    '--ds-breadcrumb-link-color': c.link,
    '--ds-breadcrumb-link-active-color': c.text,
    '--ds-banner-text-background': c.bannerOverlay,
    '--ds-home-news-link-color': newsLink,
    '--ds-home-news-link-hover-color': shade(newsLink, 0.2),
    '--ds-home-news-background-color': c.surface,
    '--ds-thumbnail-placeholder-background': c.surface,
    '--ds-thumbnail-placeholder-border': `1px solid ${c.border}`,
    '--ds-thumbnail-placeholder-color': c.muted,
    '--ds-slider-color': c.primary,
    '--ds-slider-handle-color': c.primary,
  };
  const varBlock = Object.entries(vars).map(([k, v]) => `  ${k}: ${v};`).join('\n');

  const css: string[] = [
    `${root} {\n${varBlock}\n  color-scheme: ${mode};\n}`,
    `${ap} #main-site-header { color: ${c.headerText}; }`,
    btnVars(ap, 'primary', fill, d.primaryInk),
    btnVars(ap, 'secondary', secondary, readableOnAll(secondary, [c.background, cardBg])),
    `${ap} .btn-link { --bs-btn-color: ${c.link}; --bs-btn-hover-color: ${d.linkHover}; }`,
    `${ap} .pagination {
  --bs-pagination-color: ${c.link}; --bs-pagination-bg: ${c.background}; --bs-pagination-border-color: ${c.border};
  --bs-pagination-hover-color: ${d.linkHover}; --bs-pagination-hover-bg: ${c.surface}; --bs-pagination-hover-border-color: ${c.border};
  --bs-pagination-focus-color: ${d.linkHover}; --bs-pagination-focus-bg: ${c.surface};
  --bs-pagination-focus-box-shadow: 0 0 0 .25rem ${withAlpha(c.primary, 0.25)};
  --bs-pagination-active-color: ${textOn(fill)}; --bs-pagination-active-bg: ${fill}; --bs-pagination-active-border-color: ${fill};
  --bs-pagination-disabled-color: ${c.muted}; --bs-pagination-disabled-bg: ${c.background}; --bs-pagination-disabled-border-color: ${c.border};
}`,
    `${ap} :is(.form-control, .form-select):focus { border-color: ${mix(c.primary, c.background, 0.5)};
  box-shadow: 0 0 0 .25rem ${withAlpha(c.primary, 0.25)}; }`,
    `${ap} .form-check-input:checked { background-color: ${c.primary}; border-color: ${c.primary}; }`,
    `${ap} .dropdown-menu { --bs-dropdown-bg: ${c.navBg}; --bs-dropdown-color: ${c.navText}; --bs-dropdown-border-color: ${c.border};
  --bs-dropdown-link-color: ${c.navText}; --bs-dropdown-link-hover-color: ${d.navTextHover}; --bs-dropdown-link-hover-bg: ${d.navHoverBg};
  --bs-dropdown-link-active-color: ${textOn(fill)}; --bs-dropdown-link-active-bg: ${fill};
  --bs-dropdown-header-color: ${d.navHeading}; --bs-dropdown-divider-bg: ${withAlpha(c.navText, 0.15)}; }`,
    `${ap} .card { --bs-card-bg: ${cardBg}; --bs-card-border-color: ${c.border}; --bs-card-color: ${c.text};
  --bs-card-cap-bg: ${c.surface}; --bs-card-cap-color: ${c.text}; }`,
    `${ap} .list-group { --bs-list-group-bg: ${cardBg}; --bs-list-group-color: ${c.text}; --bs-list-group-border-color: ${c.border};
  --bs-list-group-action-color: ${c.text}; --bs-list-group-action-hover-color: ${c.text}; --bs-list-group-action-hover-bg: ${c.surface};
  --bs-list-group-active-bg: ${fill}; --bs-list-group-active-border-color: ${fill}; --bs-list-group-active-color: ${textOn(fill)}; }`,
    `${ap} .nav-pills { --bs-nav-pills-link-active-bg: ${fill}; --bs-nav-pills-link-active-color: ${textOn(fill)}; }`,
    `${ap} .nav { --bs-nav-link-color: ${c.link}; --bs-nav-link-hover-color: ${d.linkHover}; }`,
    `${ap} .nav-tabs { --bs-nav-tabs-border-color: ${c.border}; --bs-nav-tabs-link-hover-border-color: ${c.border};
  --bs-nav-tabs-link-active-color: ${c.text}; --bs-nav-tabs-link-active-bg: ${c.background};
  --bs-nav-tabs-link-active-border-color: ${c.border} ${c.border} ${c.background}; }`,
    // tables: statistics, metadata, admin lists; head and stripes from the palette
    `${ap} .table { --bs-table-color: ${c.text}; --bs-table-bg: transparent; --bs-table-accent-bg: transparent; --bs-table-border-color: ${c.border};
  --bs-table-striped-color: ${c.text}; --bs-table-striped-bg: ${stripe};
  --bs-table-hover-color: ${c.text}; --bs-table-hover-bg: ${d.tableHover};
  --bs-table-active-color: ${c.text}; --bs-table-active-bg: ${d.tableActive}; }`,
    // (the statistics tables have their header row in <tbody>)
    `${ap} .table > thead > tr > :is(th, td), ${ap} .table > tbody > tr:has(> th[scope="col"]) > * { background-color: ${c.surface}; color: ${c.text};
  border-bottom-color: ${mix(c.border, c.text, 0.25)}; }`,
    `${ap} .facet-filter, ${ap} .setting-option, ${ap} .advanced-search { background-color: ${c.surface}; color: ${c.text}; }`,
    `${ap} .facet-filter .filter-name, ${ap} .facet-filter .filter-toggle { color: ${c.text}; }`,
    `${ap} ds-breadcrumbs .breadcrumb { background-color: var(--ds-breadcrumb-bg); }`,
    `${ap} .text-muted { color: ${c.muted} !important; }`,
    `${ap} .text-primary { color: ${d.primaryInk} !important; }`,
    `${ap} .text-info { color: ${d.infoInk} !important; }`,
    // badges keep Bootstrap's white text whatever the background
    `${ap} .badge:is(.bg-primary, .text-bg-primary) { color: ${textOn(fill)} !important; }`,
    `${ap} .badge:is(.bg-info, .text-bg-info) { color: ${textOn(info)} !important; }`,
    `${ap} .badge:is(.bg-secondary, .text-bg-secondary) { color: ${textOn(secondary)} !important; }`,
    `${ap} .badge:is(.bg-dark, .text-bg-dark) { color: ${textOn(d.darkFill)} !important; }`,
    `${ap} ds-home-news .background-image-container { color: ${c.bannerText}; }`,
    `${ap} :is(.form-control, .form-select) { background-color: ${inputBg}; color: ${c.text}; border-color: ${dark ? c.border : mix(c.border, c.text, 0.15)}; }`,
    `${ap} :is(.form-control, .form-select):disabled { background-color: ${c.surface}; }`,
    `${ap} .form-control::placeholder { color: ${c.muted}; }`,
    `${ap} .input-group-text { background-color: ${c.surface}; color: ${c.text}; border-color: ${c.border}; }`,
    `${ap} .modal { --bs-modal-bg: ${cardBg}; --bs-modal-color: ${c.text}; --bs-modal-border-color: ${c.border};
  --bs-modal-header-border-color: ${c.border}; --bs-modal-footer-border-color: ${c.border}; }`,
    `${ap} .modal-content { background-color: ${cardBg}; color: ${c.text}; }`,
    `${ap} .popover { --bs-popover-bg: ${cardBg}; --bs-popover-body-color: ${c.text}; --bs-popover-border-color: ${c.border};
  --bs-popover-header-bg: ${c.surface}; --bs-popover-header-color: ${c.text}; }`,
    `${ap} .accordion { --bs-accordion-bg: ${cardBg}; --bs-accordion-color: ${c.text}; --bs-accordion-border-color: ${c.border};
  --bs-accordion-btn-color: ${c.text}; --bs-accordion-btn-bg: ${cardBg}; --bs-accordion-active-color: ${c.text};
  --bs-accordion-active-bg: ${c.surface}; }`,
  ];
  css.push(adminCss(ap, adminColors(theme, c, mode)));
  if (dark) {
    // Upstream markup with fixed light utility classes, and components that
    // set their own light colours (upstream's .alert-success / .alert-danger
    // text is a fixed dark green / red: unreadable on the dark alert
    // backgrounds of notifications such as "Link copied").
    css.push(`${ap} :is(.bg-white, .bg-body) { background-color: ${c.background} !important; }
${ap} .bg-light { background-color: ${c.surface} !important; color: ${c.text}; }
${ap} :is(.text-dark, .text-black, .text-body) { color: ${c.text} !important; }
${ap} .btn-light { --bs-btn-color: ${c.text}; --bs-btn-bg: ${c.surface}; --bs-btn-border-color: ${c.border};
  --bs-btn-hover-color: ${c.text}; --bs-btn-hover-bg: ${lighten(c.surface, 0.08)}; --bs-btn-hover-border-color: ${c.border};
  --bs-btn-active-color: ${c.text}; --bs-btn-active-bg: ${lighten(c.surface, 0.12)}; }
${ap} .btn-outline-dark { --bs-btn-color: ${c.text}; --bs-btn-border-color: ${c.border}; --bs-btn-hover-color: ${c.background};
  --bs-btn-hover-bg: ${c.text}; --bs-btn-hover-border-color: ${c.text}; }
${ap} .close, ${ap} .btn-close { filter: invert(1) grayscale(100%) brightness(200%); }
${ap} .tiptap, ${ap} .ProseMirror { background-color: ${inputBg}; color: ${c.text}; }
${ap} :is(code, pre) { color: ${d.code}; }
${ap} hr { color: ${c.border}; opacity: 1; }
${ap} .alert-success { color: var(--bs-success-text-emphasis); }
${ap} .alert-danger { color: var(--bs-danger-text-emphasis); }`);
  }
  return css.join('\n');
}

/** Modes the CSS is rendered for: both while visitors may switch or the device decides. */
export function renderedModes(theme: Theme): Mode[] {
  const def = defaultScheme(theme);
  if (theme.scheme.toggle || def === 'system') {
    return [theme.mode, otherMode(theme.mode)];
  }
  return [def];
}

export function renderTheme(theme: Theme): RenderedTheme {
  const warnings: string[] = [];
  const t = theme.typography;
  const radius = theme.shape.radius;
  const btnRadius = theme.shape.buttons === 'pill' ? '50rem' : theme.shape.buttons === 'square' ? '0' : `${radius}px`;
  const shadow = {
    none: ['none', 'none'],
    soft: ['0 1px 2px rgba(0, 0, 0, .06), 0 4px 14px rgba(0, 0, 0, .06)', '0 4px 10px rgba(0, 0, 0, .08), 0 12px 28px rgba(0, 0, 0, .10)'],
    strong: ['0 2px 6px rgba(0, 0, 0, .14), 0 10px 30px rgba(0, 0, 0, .14)', '0 6px 14px rgba(0, 0, 0, .18), 0 18px 40px rgba(0, 0, 0, .18)'],
  }[theme.shape.shadow];
  const logo = theme.header.logoHeight;
  const headerHeight = theme.header.variant === 'compact' ? logo + 16 : logo + 40;
  const bodyFont = fontStack(t.body);
  const headFont = fontStack(t.headings);
  const def = defaultScheme(theme);
  const initial: Mode = def === 'system' ? theme.mode : def;

  const vars: Record<string, string> = {
    '--ap-shadow': shadow[0],
    '--ap-shadow-hover': shadow[1],
    '--ap-btn-radius': btnRadius,
    '--ap-side-width': '17rem',
    '--bs-border-radius': `${radius}px`,
    '--bs-border-radius-sm': `${Math.round(radius * 0.7)}px`,
    '--bs-border-radius-lg': `${Math.round(radius * 1.4)}px`,
    '--bs-border-radius-xl': `${Math.round(radius * 2)}px`,
    '--bs-body-font-family': bodyFont,
    '--bs-font-sans-serif': bodyFont,
    '--bs-body-line-height': String(t.lineHeight),
    '--ds-header-logo-height': `${logo}px`,
    '--ds-header-height': `${headerHeight}px`,
    '--ds-header-navbar-border-bottom-height': theme.header.accentBar ? '5px' : '0px',
    '--ds-content-spacing': theme.shape.density === 'compact' ? '.75rem' : theme.shape.density === 'spacious' ? '2rem' : '1rem',
  };
  const varBlock = Object.entries(vars).map(([k, v]) => `  ${k}: ${v};`).join('\n');

  const headingSel = 'h1, h2, h3, h4, h5, h6, .h1, .h2, .h3, .h4, .h5, .h6, .display-1, .display-2, .display-3, .display-4';
  const css: string[] = [
    `/* dspace-iplweb appearance: ${theme.name.replace(/[*/<>]/g, '')} */`,
    `html:root {\n${varBlock}\n  font-size: ${t.baseSize}px;\n}`,
    ...renderedModes(theme).map((mode) =>
      colorCss(theme, schemeColors(theme, mode), mode, mode === theme.mode ? '' : `${mode} mode: `, warnings)),
    containerCss(theme.layout.width),
    `html[data-ap] body { background-color: var(--bs-body-bg); color: var(--bs-body-color); font-family: var(--bs-body-font-family);
  line-height: ${t.lineHeight}; }`,
    `html[data-ap] :is(${headingSel}) { font-family: ${headFont}; font-weight: ${t.headingWeight};
  letter-spacing: ${t.headingSpacing}em; text-transform: ${t.headingCase === 'uppercase' ? 'uppercase' : 'none'};
  font-variant: ${t.headingCase === 'small-caps' ? 'small-caps' : 'normal'}; }`,
    'html[data-ap] #main-site-header { background-color: var(--ds-header-bg); }',
    'html[data-ap] img#header-logo { height: var(--ds-header-logo-height); }',
    `html[data-ap] .btn { --bs-btn-border-radius: ${btnRadius}; --bs-btn-font-family: ${bodyFont}; }`,
    // drop-down items keep their highlight inside the menu's rounded outline
    `html[data-ap] .dropdown-menu { --bs-dropdown-padding-x: .3rem; --bs-dropdown-padding-y: .3rem;
  --bs-dropdown-item-border-radius: max(2px, calc(var(--bs-border-radius) - .3rem)); }
html[data-ap] .dropdown-menu :is(.dropdown-item, a.ds-menu-item, .username-email-wrapper) { border-radius: var(--bs-dropdown-item-border-radius); }`,
    // nothing widens the page on phones: the bottom footer links (cookies,
    // accessibility, ...) wrap; the home banner's shades (.container::before
    // and ::after, 300px beyond the container) are clipped; a hidden button
    // in a .row (range filter) got the row's width: 100% and stuck out;
    // pagination wraps (large type)
    `html[data-ap] ds-footer .bottom-footer .content-container { max-width: 100%; }
html[data-ap] ds-footer .bottom-footer .footer-info { flex-wrap: wrap; row-gap: .25rem; }
html[data-ap] .background-image-container { overflow-x: clip; }
html[data-ap] .row > .sr-only:not(:focus) { width: 1px; }
html[data-ap] ngb-pagination .pagination { flex-wrap: wrap; }`,
    // current page in the top menu (class added at build time, see build.js):
    // a bar in the link's own colour (below in the bar, on the left in
    // drop-downs and the side column), so it reads wherever the menu is
    `html[data-ap] #main-site-navigation a.ds-menu-item.ap-current:not(.dropdown-menu *, [role="menu"] *) { box-shadow: inset 0 -3px 0 currentColor; }
html[data-ap] #main-site-navigation :is(.dropdown-menu, [role="menu"]) a.ds-menu-item.ap-current,
html[data-ap][data-ap-header="side"] #main-site-navigation a.ds-menu-item.ap-current { box-shadow: inset 3px 0 0 currentColor; font-weight: 600; }`,
  ];
  css.push(layoutCss(theme));

  if (theme.customCss) {
    const check = checkCustomCss(theme.customCss, theme.customCssExternal);
    if (check.ok) {
      css.push(`/* custom CSS */\n${check.css}`);
    } else {
      warnings.push(...check.errors.map((e) => `custom CSS not applied: ${e}`));
    }
  }

  const attrs: Record<string, string> = {
    'data-ap': theme.preset || 'custom',
    'data-ap-header': theme.header.variant,
    'data-ap-banner': theme.home.banner,
    'data-ap-results': theme.results.layout,
    'data-ap-filters': theme.results.filters,
    'data-ap-item': theme.item.layout,
    'data-ap-footer': theme.footer.variant,
    'data-ap-width': theme.layout.width,
    'data-bs-theme': initial,
    'data-ap-scheme': def,
  };
  if (theme.scheme.toggle) attrs['data-ap-toggle'] = '';
  if (theme.header.sticky) attrs['data-ap-sticky'] = '';
  if (theme.header.megaMenu) attrs['data-ap-mega'] = '';

  const fontLinks = [...new Set([fontStylesheet(t.body), fontStylesheet(t.headings)].filter((l): l is string => !!l))];
  return { css: css.join('\n'), attrs, fontLinks, warnings };
}
