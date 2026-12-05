// dspace-iplweb appearance: the theme document (stored as JSON in the Site
// field dspace.cms.theme) and its defaults. Documentation: docs/appearance.md.

export const THEME_VERSION = 1;

export const HEADER_VARIANTS = ['classic', 'centered', 'compact', 'side', 'bottom', 'overlay'] as const;
export const BANNER_STYLES = ['image', 'tall', 'split', 'plain', 'none'] as const;
export const HOME_SECTIONS = ['header', 'banner', 'search', 'news', 'communities', 'recent'] as const;
export const RECENT_STYLES = ['list', 'cards', 'scroller'] as const;
export const COMMUNITY_STYLES = ['list', 'cards'] as const;
export const SEARCH_STYLES = ['standard', 'large'] as const;
export const RESULT_LAYOUTS = ['list', 'compact', 'cards', 'gallery'] as const;
export const FILTER_POSITIONS = ['left', 'right', 'top', 'hidden'] as const;
export const ITEM_LAYOUTS = ['classic', 'hero', 'wide', 'reading', 'reversed'] as const;
export const FOOTER_VARIANTS = ['default', 'minimal', 'centered', 'dark', 'light'] as const;
export const WIDTHS = ['narrow', 'standard', 'wide', 'full'] as const;
export const MODES = ['light', 'dark'] as const;
/** what visitors see before they use the light/dark switch ('theme' = the theme's own mode) */
export const SCHEME_DEFAULTS = ['theme', 'light', 'dark', 'system'] as const;
export const HEADING_CASES = ['none', 'uppercase', 'small-caps'] as const;
export const BUTTON_STYLES = ['rounded', 'pill', 'square'] as const;
export const SHADOWS = ['none', 'soft', 'strong'] as const;
export const DENSITIES = ['compact', 'normal', 'spacious'] as const;
/**
 * Colours of the administrator sidebar: `theme` = derived from the palette
 * (surface, text, primary) in each mode, `neutral` = greys (light in light
 * mode, dark in dark mode), `dark` = dark in both modes, tinted with the
 * primary colour, `dspace` = upstream DSpace navy, `custom` = admin.bg /
 * admin.text / admin.accent in both modes.
 */
export const ADMIN_SIDEBAR_STYLES = ['theme', 'neutral', 'dark', 'dspace', 'custom'] as const;

export type HeaderVariant = typeof HEADER_VARIANTS[number];
export type BannerStyle = typeof BANNER_STYLES[number];
export type HomeSection = typeof HOME_SECTIONS[number];

/**
 * Sections added after themes were first stored. A stored theme whose order
 * does not mention one (and does not list it in `home.hidden`) predates it:
 * the section is shown, placed before the community list (after the search
 * box when there is no community list, else last). Older sections keep the
 * original rule: not in the order = hidden.
 */
export const LATE_SECTIONS: readonly HomeSection[] = ['news'];

/** Where a late section goes in an order that predates it. */
export function withLateSection(order: HomeSection[], section: HomeSection): HomeSection[] {
  if (order.includes(section)) return order;
  const out = [...order];
  const communities = out.indexOf('communities');
  const search = out.indexOf('search');
  const at = communities >= 0 ? communities : search >= 0 ? search + 1 : out.length;
  out.splice(at, 0, section);
  return out;
}

/** The sections an order leaves out (hidden), in their default order. */
export function hiddenSections(order: readonly HomeSection[]): HomeSection[] {
  return HOME_SECTIONS.filter((s) => !order.includes(s));
}
export type ResultLayout = typeof RESULT_LAYOUTS[number];
export type FilterPosition = typeof FILTER_POSITIONS[number];
export type ItemLayout = typeof ITEM_LAYOUTS[number];
export type FooterVariant = typeof FOOTER_VARIANTS[number];
export type Mode = typeof MODES[number];
export type SchemeDefault = typeof SCHEME_DEFAULTS[number];
export type AdminSidebarStyle = typeof ADMIN_SIDEBAR_STYLES[number];

export interface ThemeColors {
  /** buttons, active states, pagination */
  primary: string;
  /** highlights: header bottom bar, badges, focus */
  accent: string;
  link: string;
  /** page background */
  background: string;
  /** cards, filter boxes, breadcrumbs, top footer */
  surface: string;
  text: string;
  /** secondary text */
  muted: string;
  border: string;
  headerBg: string;
  headerText: string;
  /** menu bar background (centered header, side and bottom navigation, dropdowns) */
  navBg: string;
  navText: string;
  footerBg: string;
  footerText: string;
  bannerText: string;
  /** box behind the text on the home page banner (may be translucent) */
  bannerOverlay: string;
}

export interface Theme {
  version: number;
  name: string;
  preset: string;
  /** the mode `colors` are designed for */
  mode: Mode;
  colors: ThemeColors;
  /**
   * Light/dark switch for visitors. The opposite mode's colours are derived
   * from `colors` (palette.ts, oppositeColors); `alternate` overrides single
   * colours of that derived palette.
   */
  scheme: {
    default: SchemeDefault;
    /** show the switch in the header */
    toggle: boolean;
    alternate: Partial<ThemeColors>;
  };
  typography: {
    body: string;
    headings: string;
    /** root font size in px */
    baseSize: number;
    headingWeight: number;
    headingCase: typeof HEADING_CASES[number];
    /** letter spacing of headings, em */
    headingSpacing: number;
    lineHeight: number;
  };
  shape: {
    /** px */
    radius: number;
    buttons: typeof BUTTON_STYLES[number];
    shadow: typeof SHADOWS[number];
    density: typeof DENSITIES[number];
  };
  layout: {
    width: typeof WIDTHS[number];
  };
  header: {
    variant: HeaderVariant;
    /** px */
    logoHeight: number;
    sticky: boolean;
    megaMenu: boolean;
    accentBar: boolean;
  };
  home: {
    banner: BannerStyle;
    /** sections in display order; sections not listed are hidden */
    order: HomeSection[];
    /**
     * The sections hidden on purpose (always the complement of `order` after
     * validation). Stored so that a hidden late section (LATE_SECTIONS) stays
     * hidden instead of being read as a theme that predates it.
     */
    hidden: HomeSection[];
    recent: typeof RECENT_STYLES[number];
    communities: typeof COMMUNITY_STYLES[number];
    search: typeof SEARCH_STYLES[number];
  };
  results: {
    layout: ResultLayout;
    columns: number;
    filters: FilterPosition;
    thumbnails: boolean;
  };
  item: {
    layout: ItemLayout;
  };
  footer: {
    variant: FooterVariant;
  };
  /**
   * The administrator sidebar (absent in themes saved before it: `theme`).
   * bg/text/accent are used by the `custom` style only; hover, open
   * sections and the current page are derived from them.
   */
  admin: {
    sidebar: AdminSidebarStyle;
    bg: string;
    text: string;
    /** current page marker and its tint, focus ring */
    accent: string;
  };
  customCss: string;
  /** allow @import and url() to other hosts in customCss */
  customCssExternal: boolean;
  meta: {
    savedAt?: string;
    savedBy?: string;
    note?: string;
  };
}

/** The upstream DSpace 10 "dspace" theme expressed as a theme document. */
export const DEFAULT_THEME: Theme = {
  version: THEME_VERSION,
  name: 'DSpace',
  preset: 'dspace',
  mode: 'light',
  colors: {
    primary: '#43515f',
    accent: '#92c642',
    link: '#1e6f90',
    background: '#ffffff',
    surface: '#f8f9fa',
    text: '#343a40',
    muted: '#69727a',
    border: '#dee2e6',
    headerBg: '#ffffff',
    headerText: '#43515f',
    navBg: '#ffffff',
    navText: '#43515f',
    footerBg: '#43515f',
    footerText: '#ffffff',
    bannerText: '#ffffff',
    bannerOverlay: 'rgba(0, 0, 0, 0.58)',
  },
  scheme: {
    default: 'theme',
    toggle: true,
    alternate: {},
  },
  typography: {
    body: 'nunito',
    headings: 'nunito',
    baseSize: 16,
    headingWeight: 500,
    headingCase: 'none',
    headingSpacing: 0,
    lineHeight: 1.5,
  },
  shape: {
    radius: 6,
    buttons: 'rounded',
    shadow: 'none',
    density: 'normal',
  },
  layout: {
    width: 'standard',
  },
  header: {
    variant: 'classic',
    logoHeight: 40,
    sticky: false,
    megaMenu: false,
    accentBar: true,
  },
  home: {
    banner: 'image',
    order: ['header', 'banner', 'search', 'news', 'communities', 'recent'],
    recent: 'list',
    communities: 'list',
    search: 'standard',
    hidden: [],
  },
  results: {
    layout: 'list',
    columns: 3,
    filters: 'left',
    thumbnails: true,
  },
  item: {
    layout: 'classic',
  },
  footer: {
    variant: 'default',
  },
  admin: {
    sidebar: 'theme',
    bg: '#1f2933',
    text: '#f5f7fa',
    accent: '#7cc4fa',
  },
  customCss: '',
  customCssExternal: false,
  meta: {},
};

/** Deep copy (themes are plain JSON). */
export function cloneTheme<T>(theme: T): T {
  return JSON.parse(JSON.stringify(theme));
}
