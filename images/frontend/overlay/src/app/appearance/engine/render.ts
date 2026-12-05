// dspace-iplweb appearance: theme document → CSS, <html> attributes and font
// stylesheets. Pure function, used on the server (SSR), in the browser and in
// the designer's preview; unit tested in images/frontend/appearance/test/.

import {
  contrast,
  darken,
  isDark,
  lighten,
  mix,
  rgbTriplet,
  shade,
  textOn,
  withAlpha,
} from './color';
import {
  fontStack,
  fontStylesheet,
} from './fonts';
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

function btnVars(ap: string, name: string, bg: string): string {
  const fg = textOn(bg);
  const hover = shade(bg, 0.15);
  const active = shade(bg, 0.22);
  return `${ap} .btn-${name} {
  --bs-btn-color: ${fg}; --bs-btn-bg: ${bg}; --bs-btn-border-color: ${bg};
  --bs-btn-hover-color: ${textOn(hover)}; --bs-btn-hover-bg: ${hover}; --bs-btn-hover-border-color: ${shade(bg, 0.2)};
  --bs-btn-focus-shadow-rgb: ${rgbTriplet(bg)};
  --bs-btn-active-color: ${textOn(active)}; --bs-btn-active-bg: ${active}; --bs-btn-active-border-color: ${shade(bg, 0.25)};
  --bs-btn-disabled-color: ${fg}; --bs-btn-disabled-bg: ${bg}; --bs-btn-disabled-border-color: ${bg};
}
${ap} .btn-outline-${name} {
  --bs-btn-color: ${bg}; --bs-btn-border-color: ${bg};
  --bs-btn-hover-color: ${fg}; --bs-btn-hover-bg: ${bg}; --bs-btn-hover-border-color: ${bg};
  --bs-btn-focus-shadow-rgb: ${rgbTriplet(bg)};
  --bs-btn-active-color: ${fg}; --bs-btn-active-bg: ${bg}; --bs-btn-active-border-color: ${bg};
  --bs-btn-disabled-color: ${bg}; --bs-btn-disabled-border-color: ${bg};
}`;
}

/** Theme colours of one mode as CSS: variables and colour rules, scoped to <html data-bs-theme="mode">. */
function colorCss(theme: Theme, c: ThemeColors, mode: Mode, label: string, warnings: string[]): string {
  const dark = mode === 'dark';
  // :where() keeps the specificity the rules had before the light/dark switch.
  const scope = `:where([data-bs-theme="${mode}"])`;
  const root = `html:root${scope}`;
  const ap = `html[data-ap]${scope}`;
  const secondary = mix(c.muted, c.text, 0.3);
  const cardBg = dark ? lighten(c.background, 0.05) : c.background;
  const navBorder = withAlpha(c.navText, 0.15);
  const topFooterBg = theme.footer.variant === 'light' ? c.surface : (dark ? lighten(c.surface, 0.04) : darken(c.surface, 0.04));
  const footerBg = theme.footer.variant === 'light' ? c.surface
    : theme.footer.variant === 'dark' && !isDark(c.footerBg) ? darken(c.footerBg, 0.6) : c.footerBg;
  const footerText = theme.footer.variant === 'light' ? c.text
    : theme.footer.variant === 'dark' && !isDark(c.footerBg) ? '#f1f3f5' : c.footerText;
  const bannerFlat = flatten(c.bannerOverlay, '#000000');
  const newsLink = contrast(c.accent, bannerFlat) >= 3 ? c.accent : textOn(bannerFlat, darken(c.accent, 0.5), lighten(c.accent, 0.6));
  const navHover = contrast(c.accent, c.headerBg) >= 3 ? c.accent : shade(c.headerText, 0.25);
  const inputBg = dark ? lighten(c.background, 0.06) : c.background;
  const stripe = withAlpha(c.text, dark ? 0.06 : 0.04);

  for (const [fg, bg, what] of [
    [c.text, c.background, 'text on the page background'],
    [c.link, c.background, 'links on the page background'],
    [c.headerText, c.headerBg, 'header text'],
    [footerText, footerBg, 'footer text'],
    [c.bannerText, bannerFlat, 'banner text'],
  ] as [string, string, string][]) {
    const ratio = contrast(fg, flatten(bg, c.background));
    if (ratio < 3) warnings.push(`${label}low contrast (${ratio.toFixed(1)}:1) for ${what}`);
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
    '--ap-nav-bg-hover': shade(c.navBg, 0.06),
    '--ap-nav-text': c.navText,
    '--ap-nav-border': navBorder,
    '--ap-footer-bg': footerBg,
    '--ap-footer-text': footerText,
    '--ap-footer-rule': withAlpha(footerText, 0.15),
    '--ap-top-footer-bg': topFooterBg,
    '--ap-top-footer-text': textOn(topFooterBg, c.text, '#f1f3f5'),
    '--ap-hero-bg': dark ? darken(c.background, 0.35) : mix(c.surface, c.text, 0.88),
    '--ap-banner-plain-bg': c.primary,
    '--ap-banner-plain-text': textOn(c.primary),
    '--ap-toggle-icon': c.headerText,
    // Bootstrap 5.3
    '--bs-primary': c.primary,
    '--bs-primary-rgb': rgbTriplet(c.primary),
    '--bs-secondary': secondary,
    '--bs-secondary-rgb': rgbTriplet(secondary),
    '--bs-info': c.link,
    '--bs-info-rgb': rgbTriplet(c.link),
    '--bs-dark': dark ? lighten(c.background, 0.12) : c.primary,
    '--bs-dark-rgb': rgbTriplet(dark ? lighten(c.background, 0.12) : c.primary),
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
    '--bs-link-hover-color': shade(c.link, 0.18),
    '--bs-link-hover-color-rgb': rgbTriplet(shade(c.link, 0.18)),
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
    '--ds-expandable-navbar-link-bg-hover': shade(c.navBg, 0.06),
    '--ds-expandable-navbar-link-color': c.navText,
    '--ds-expandable-navbar-link-color-hover': c.navText,
    '--ds-user-menu-bg': c.navBg,
    '--ds-user-menu-dropdown-link-bg': c.navBg,
    '--ds-user-menu-dropdown-link-bg-hover': shade(c.navBg, 0.06),
    '--ds-user-menu-dropdown-link-color': c.navText,
    '--ds-user-menu-dropdown-link-color-hover': c.navText,
    '--ds-user-menu-username-color': c.navText,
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
    btnVars(ap, 'primary', c.primary),
    btnVars(ap, 'secondary', secondary),
    `${ap} .btn-link { --bs-btn-color: ${c.link}; --bs-btn-hover-color: ${shade(c.link, 0.18)}; }`,
    `${ap} .pagination {
  --bs-pagination-color: ${c.link}; --bs-pagination-bg: ${c.background}; --bs-pagination-border-color: ${c.border};
  --bs-pagination-hover-color: ${shade(c.link, 0.18)}; --bs-pagination-hover-bg: ${c.surface}; --bs-pagination-hover-border-color: ${c.border};
  --bs-pagination-focus-color: ${shade(c.link, 0.18)}; --bs-pagination-focus-bg: ${c.surface};
  --bs-pagination-focus-box-shadow: 0 0 0 .25rem ${withAlpha(c.primary, 0.25)};
  --bs-pagination-active-color: ${textOn(c.primary)}; --bs-pagination-active-bg: ${c.primary}; --bs-pagination-active-border-color: ${c.primary};
  --bs-pagination-disabled-color: ${c.muted}; --bs-pagination-disabled-bg: ${c.background}; --bs-pagination-disabled-border-color: ${c.border};
}`,
    `${ap} :is(.form-control, .form-select):focus { border-color: ${mix(c.primary, c.background, 0.5)};
  box-shadow: 0 0 0 .25rem ${withAlpha(c.primary, 0.25)}; }`,
    `${ap} .form-check-input:checked { background-color: ${c.primary}; border-color: ${c.primary}; }`,
    `${ap} .dropdown-menu { --bs-dropdown-bg: ${c.navBg}; --bs-dropdown-color: ${c.navText}; --bs-dropdown-border-color: ${c.border};
  --bs-dropdown-link-color: ${c.navText}; --bs-dropdown-link-hover-color: ${c.navText}; --bs-dropdown-link-hover-bg: ${shade(c.navBg, 0.06)};
  --bs-dropdown-link-active-color: ${textOn(c.primary)}; --bs-dropdown-link-active-bg: ${c.primary};
  --bs-dropdown-header-color: ${mix(c.navText, c.navBg, 0.3)}; --bs-dropdown-divider-bg: ${withAlpha(c.navText, 0.15)}; }`,
    `${ap} .card { --bs-card-bg: ${cardBg}; --bs-card-border-color: ${c.border}; --bs-card-color: ${c.text};
  --bs-card-cap-bg: ${c.surface}; --bs-card-cap-color: ${c.text}; }`,
    `${ap} .list-group { --bs-list-group-bg: ${cardBg}; --bs-list-group-color: ${c.text}; --bs-list-group-border-color: ${c.border};
  --bs-list-group-action-color: ${c.text}; --bs-list-group-action-hover-color: ${c.text}; --bs-list-group-action-hover-bg: ${c.surface};
  --bs-list-group-active-bg: ${c.primary}; --bs-list-group-active-border-color: ${c.primary}; --bs-list-group-active-color: ${textOn(c.primary)}; }`,
    `${ap} .nav-pills { --bs-nav-pills-link-active-bg: ${c.primary}; --bs-nav-pills-link-active-color: ${textOn(c.primary)}; }`,
    `${ap} .nav { --bs-nav-link-color: ${c.link}; --bs-nav-link-hover-color: ${shade(c.link, 0.18)}; }`,
    `${ap} .nav-tabs { --bs-nav-tabs-border-color: ${c.border}; --bs-nav-tabs-link-hover-border-color: ${c.border};
  --bs-nav-tabs-link-active-color: ${c.text}; --bs-nav-tabs-link-active-bg: ${c.background};
  --bs-nav-tabs-link-active-border-color: ${c.border} ${c.border} ${c.background}; }`,
    // tables: statistics, metadata, admin lists; head and stripes from the palette
    `${ap} .table { --bs-table-color: ${c.text}; --bs-table-bg: transparent; --bs-table-accent-bg: transparent; --bs-table-border-color: ${c.border};
  --bs-table-striped-color: ${c.text}; --bs-table-striped-bg: ${stripe};
  --bs-table-hover-color: ${c.text}; --bs-table-hover-bg: ${withAlpha(c.primary, dark ? 0.14 : 0.07)};
  --bs-table-active-color: ${c.text}; --bs-table-active-bg: ${withAlpha(c.primary, 0.12)}; }`,
    // (the statistics tables have their header row in <tbody>)
    `${ap} .table > thead > tr > :is(th, td), ${ap} .table > tbody > tr:has(> th[scope="col"]) > * { background-color: ${c.surface}; color: ${c.text};
  border-bottom-color: ${mix(c.border, c.text, 0.25)}; }`,
    `${ap} .facet-filter, ${ap} .setting-option, ${ap} .advanced-search { background-color: ${c.surface}; color: ${c.text}; }`,
    `${ap} .facet-filter .filter-name, ${ap} .facet-filter .filter-toggle { color: ${c.text}; }`,
    `${ap} ds-breadcrumbs .breadcrumb { background-color: var(--ds-breadcrumb-bg); }`,
    `${ap} .text-muted { color: ${c.muted} !important; }`,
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
  if (dark) {
    // Upstream markup with fixed light utility classes, and components that
    // set their own light colours.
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
${ap} :is(code, pre) { color: ${lighten(c.accent, 0.2)}; }
${ap} hr { color: ${c.border}; opacity: 1; }`);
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
