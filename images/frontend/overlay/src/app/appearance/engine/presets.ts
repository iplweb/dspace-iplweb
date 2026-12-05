// dspace-iplweb appearance: ready-made themes ("motywy"). Each is a partial
// theme document completed with the defaults; the designer applies one and
// the administrator tweaks it. Names are translation keys
// (appearance.preset.<id>.name / .description).

import { Theme } from './theme.model';
import { validateTheme } from './validate';

export interface Preset {
  id: string;
  theme: Theme;
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends (infer U)[] ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K] };

const PARTIALS: Record<string, DeepPartial<Theme>> = {
  dspace: {
    name: 'Klasyczny DSpace',
  },
  university: {
    name: 'Uczelnia',
    colors: {
      primary: '#1f3a5f', accent: '#c8a24a', link: '#1f5f9f', background: '#ffffff', surface: '#f4f6f9',
      text: '#1d2733', muted: '#5b6675', border: '#dde3ea', headerBg: '#ffffff', headerText: '#1f3a5f',
      navBg: '#1f3a5f', navText: '#ffffff', footerBg: '#16293f', footerText: '#e8edf3',
      bannerText: '#ffffff', bannerOverlay: 'rgba(22, 41, 63, 0.72)',
    },
    typography: { body: 'source-sans-3', headings: 'source-serif-4', baseSize: 17, headingWeight: 600, lineHeight: 1.6 },
    shape: { radius: 4, buttons: 'rounded', shadow: 'soft', density: 'normal' },
    header: { variant: 'centered', logoHeight: 56, sticky: false, megaMenu: true, accentBar: true },
    home: { banner: 'image', order: ['banner', 'search', 'header', 'communities', 'recent'], recent: 'cards', communities: 'cards', search: 'large' },
    results: { layout: 'list', columns: 3, filters: 'left', thumbnails: true },
    item: { layout: 'wide' },
    footer: { variant: 'dark' },
  },
  gallery: {
    name: 'Galeria / Muzeum',
    mode: 'dark',
    colors: {
      primary: '#d9b26f', accent: '#d9b26f', link: '#e8c98f', background: '#111214', surface: '#1b1d21',
      text: '#ecebe8', muted: '#a3a19c', border: '#2e3036', headerBg: '#0b0c0e', headerText: '#f4f2ee',
      navBg: '#16171a', navText: '#f4f2ee', footerBg: '#0b0c0e', footerText: '#c9c6bf',
      bannerText: '#ffffff', bannerOverlay: 'rgba(0, 0, 0, 0.35)',
    },
    typography: { body: 'inter', headings: 'fraunces', baseSize: 16, headingWeight: 400, headingCase: 'none', headingSpacing: -0.01, lineHeight: 1.6 },
    shape: { radius: 2, buttons: 'square', shadow: 'none', density: 'spacious' },
    layout: { width: 'wide' },
    header: { variant: 'overlay', logoHeight: 44, sticky: false, megaMenu: false, accentBar: false },
    home: { banner: 'tall', order: ['banner', 'recent', 'search', 'communities'], recent: 'scroller', communities: 'cards', search: 'large' },
    results: { layout: 'gallery', columns: 4, filters: 'top', thumbnails: true },
    item: { layout: 'hero' },
    footer: { variant: 'minimal' },
  },
  minimal: {
    name: 'Minimalistyczny',
    colors: {
      primary: '#111111', accent: '#111111', link: '#0b57d0', background: '#ffffff', surface: '#f7f7f7',
      text: '#111111', muted: '#666666', border: '#e6e6e6', headerBg: '#ffffff', headerText: '#111111',
      navBg: '#ffffff', navText: '#111111', footerBg: '#ffffff', footerText: '#666666',
      bannerText: '#111111', bannerOverlay: 'rgba(255, 255, 255, 0.88)',
    },
    typography: { body: 'inter', headings: 'inter', baseSize: 16, headingWeight: 700, headingSpacing: -0.02, lineHeight: 1.55 },
    shape: { radius: 0, buttons: 'square', shadow: 'none', density: 'compact' },
    layout: { width: 'narrow' },
    header: { variant: 'compact', logoHeight: 32, sticky: true, megaMenu: false, accentBar: false },
    home: { banner: 'plain', order: ['header', 'search', 'recent', 'communities'], recent: 'list', communities: 'list', search: 'large' },
    results: { layout: 'compact', columns: 3, filters: 'right', thumbnails: false },
    item: { layout: 'reading' },
    footer: { variant: 'minimal' },
  },
  archive: {
    name: 'Archiwum',
    colors: {
      primary: '#6b4f2f', accent: '#9c6b30', link: '#7a4a14', background: '#fbf7ef', surface: '#f2eadb',
      text: '#2d261d', muted: '#6e6354', border: '#e0d4bf', headerBg: '#f2eadb', headerText: '#3b2f22',
      navBg: '#fbf7ef', navText: '#3b2f22', footerBg: '#3b2f22', footerText: '#f2eadb',
      bannerText: '#fbf7ef', bannerOverlay: 'rgba(59, 47, 34, 0.75)',
    },
    typography: { body: 'crimson-pro', headings: 'eb-garamond', baseSize: 19, headingWeight: 500, headingCase: 'small-caps', headingSpacing: 0.02, lineHeight: 1.65 },
    shape: { radius: 2, buttons: 'square', shadow: 'none', density: 'normal' },
    header: { variant: 'centered', logoHeight: 60, sticky: false, megaMenu: false, accentBar: false },
    home: { banner: 'split', order: ['banner', 'header', 'search', 'communities', 'recent'], recent: 'list', communities: 'list', search: 'standard' },
    results: { layout: 'list', columns: 3, filters: 'left', thumbnails: true },
    item: { layout: 'reading' },
    footer: { variant: 'centered' },
  },
  modern: {
    name: 'Nowoczesny',
    colors: {
      primary: '#5b3df5', accent: '#ff6b57', link: '#4a2fe0', background: '#f7f7fb', surface: '#ffffff',
      text: '#16142b', muted: '#5f5d75', border: '#e4e3f0', headerBg: '#16142b', headerText: '#ffffff',
      navBg: '#ffffff', navText: '#16142b', footerBg: '#16142b', footerText: '#d9d7f0',
      bannerText: '#ffffff', bannerOverlay: 'rgba(91, 61, 245, 0.78)',
    },
    typography: { body: 'dm-sans', headings: 'space-grotesk', baseSize: 16, headingWeight: 700, headingSpacing: -0.02, lineHeight: 1.55 },
    shape: { radius: 14, buttons: 'pill', shadow: 'soft', density: 'normal' },
    layout: { width: 'wide' },
    header: { variant: 'side', logoHeight: 44, sticky: false, megaMenu: false, accentBar: true },
    home: { banner: 'image', order: ['banner', 'search', 'recent', 'communities', 'header'], recent: 'cards', communities: 'cards', search: 'large' },
    results: { layout: 'cards', columns: 3, filters: 'left', thumbnails: true },
    item: { layout: 'wide' },
    footer: { variant: 'dark' },
  },
  library: {
    name: 'Biblioteka cyfrowa',
    colors: {
      primary: '#1e6b52', accent: '#e0a526', link: '#17694f', background: '#ffffff', surface: '#f1f6f3',
      text: '#1f2a25', muted: '#5c6b64', border: '#d8e3dd', headerBg: '#1e6b52', headerText: '#ffffff',
      navBg: '#ffffff', navText: '#1f2a25', footerBg: '#163f32', footerText: '#e3efe9',
      bannerText: '#ffffff', bannerOverlay: 'rgba(22, 63, 50, 0.7)',
    },
    typography: { body: 'open-sans', headings: 'merriweather', baseSize: 16, headingWeight: 700, lineHeight: 1.6 },
    shape: { radius: 6, buttons: 'rounded', shadow: 'soft', density: 'compact' },
    header: { variant: 'classic', logoHeight: 44, sticky: true, megaMenu: false, accentBar: true },
    home: { banner: 'image', order: ['header', 'banner', 'search', 'recent', 'communities'], recent: 'cards', communities: 'cards', search: 'standard' },
    results: { layout: 'compact', columns: 3, filters: 'right', thumbnails: true },
    item: { layout: 'reversed' },
    footer: { variant: 'default' },
  },
  night: {
    name: 'Nocny',
    mode: 'dark',
    colors: {
      primary: '#4da3ff', accent: '#ffb020', link: '#7cc0ff', background: '#0f1722', surface: '#172232',
      text: '#e6edf5', muted: '#9aabbf', border: '#26364a', headerBg: '#0b121b', headerText: '#e6edf5',
      navBg: '#131d2a', navText: '#e6edf5', footerBg: '#0b121b', footerText: '#9aabbf',
      bannerText: '#ffffff', bannerOverlay: 'rgba(11, 18, 27, 0.7)',
    },
    typography: { body: 'ibm-plex-sans', headings: 'ibm-plex-sans', baseSize: 16, headingWeight: 600, lineHeight: 1.55 },
    shape: { radius: 8, buttons: 'rounded', shadow: 'strong', density: 'normal' },
    header: { variant: 'bottom', logoHeight: 36, sticky: false, megaMenu: false, accentBar: true },
    home: { banner: 'plain', order: ['banner', 'search', 'communities', 'recent', 'header'], recent: 'scroller', communities: 'cards', search: 'large' },
    results: { layout: 'cards', columns: 4, filters: 'hidden', thumbnails: true },
    item: { layout: 'classic' },
    footer: { variant: 'minimal' },
  },
  journal: {
    name: 'Czasopismo naukowe',
    colors: {
      primary: '#1c2b3a', accent: '#a4262c', link: '#1a4f8b', background: '#fdfdfb', surface: '#f3f2ee',
      text: '#1a1a1a', muted: '#555555', border: '#d9d7d0', headerBg: '#fdfdfb', headerText: '#1c2b3a',
      navBg: '#fdfdfb', navText: '#1c2b3a', footerBg: '#f3f2ee', footerText: '#333333',
      bannerText: '#1a1a1a', bannerOverlay: 'rgba(253, 253, 251, 0.92)',
    },
    typography: { body: 'source-serif-4', headings: 'libre-franklin', baseSize: 18, headingWeight: 700, headingSpacing: -0.01, lineHeight: 1.7 },
    shape: { radius: 0, buttons: 'square', shadow: 'none', density: 'normal' },
    layout: { width: 'narrow' },
    header: { variant: 'compact', logoHeight: 36, sticky: false, megaMenu: false, accentBar: true },
    home: { banner: 'none', order: ['header', 'search', 'recent', 'communities'], recent: 'list', communities: 'list', search: 'standard' },
    results: { layout: 'list', columns: 3, filters: 'right', thumbnails: false },
    item: { layout: 'reading' },
    footer: { variant: 'light' },
  },
  heritage: {
    name: 'Dziedzictwo narodowe',
    colors: {
      primary: '#6d1a2a', accent: '#b8913a', link: '#7a1d30', background: '#faf6ee', surface: '#f1e9d8',
      text: '#2a1f1a', muted: '#6b5d52', border: '#dfd2b8', headerBg: '#4a0f1c', headerText: '#f5e9cc',
      navBg: '#faf6ee', navText: '#4a0f1c', footerBg: '#2e0a12', footerText: '#ead9b0',
      bannerText: '#fbf3de', bannerOverlay: 'rgba(46, 10, 18, 0.74)',
    },
    typography: { body: 'lora', headings: 'cormorant-garamond', baseSize: 18, headingWeight: 600, headingCase: 'uppercase', headingSpacing: 0.06, lineHeight: 1.65 },
    shape: { radius: 2, buttons: 'square', shadow: 'soft', density: 'spacious' },
    header: { variant: 'centered', logoHeight: 64, sticky: false, megaMenu: true, accentBar: true },
    home: { banner: 'tall', order: ['header', 'banner', 'communities', 'search', 'recent'], recent: 'scroller', communities: 'cards', search: 'large' },
    results: { layout: 'list', columns: 3, filters: 'left', thumbnails: true },
    item: { layout: 'hero' },
    footer: { variant: 'dark' },
  },
  brutalist: {
    name: 'Brutalistyczny',
    colors: {
      primary: '#0a0a0a', accent: '#ff3b00', link: '#0033cc', background: '#ffffff', surface: '#f0f0f0',
      text: '#0a0a0a', muted: '#4a4a4a', border: '#0a0a0a', headerBg: '#ffe600', headerText: '#0a0a0a',
      navBg: '#0a0a0a', navText: '#ffe600', footerBg: '#0a0a0a', footerText: '#ffffff',
      bannerText: '#0a0a0a', bannerOverlay: 'rgba(255, 230, 0, 0.94)',
    },
    typography: { body: 'work-sans', headings: 'bricolage-grotesque', baseSize: 17, headingWeight: 800, headingCase: 'uppercase', headingSpacing: -0.01, lineHeight: 1.5 },
    shape: { radius: 0, buttons: 'square', shadow: 'strong', density: 'spacious' },
    layout: { width: 'full' },
    header: { variant: 'classic', logoHeight: 48, sticky: true, megaMenu: false, accentBar: true },
    home: { banner: 'plain', order: ['header', 'banner', 'recent', 'search', 'communities'], recent: 'cards', communities: 'list', search: 'large' },
    results: { layout: 'cards', columns: 2, filters: 'top', thumbnails: true },
    item: { layout: 'wide' },
    footer: { variant: 'dark' },
  },
  nordic: {
    name: 'Skandynawski',
    colors: {
      primary: '#4a6a7c', accent: '#d98e73', link: '#35607a', background: '#f7f5f2', surface: '#ffffff',
      text: '#2b3236', muted: '#626b70', border: '#e5e0da', headerBg: '#f7f5f2', headerText: '#2b3236',
      navBg: '#ffffff', navText: '#2b3236', footerBg: '#e9eef0', footerText: '#2b3236',
      bannerText: '#2b3236', bannerOverlay: 'rgba(247, 245, 242, 0.9)',
    },
    typography: { body: 'nunito', headings: 'montserrat', baseSize: 16, headingWeight: 500, headingSpacing: 0.01, lineHeight: 1.7 },
    shape: { radius: 18, buttons: 'pill', shadow: 'soft', density: 'spacious' },
    header: { variant: 'classic', logoHeight: 40, sticky: true, megaMenu: false, accentBar: false },
    home: { banner: 'split', order: ['header', 'banner', 'search', 'communities', 'recent'], recent: 'cards', communities: 'cards', search: 'large' },
    results: { layout: 'gallery', columns: 3, filters: 'left', thumbnails: true },
    item: { layout: 'wide' },
    footer: { variant: 'centered' },
  },
  accessible: {
    name: 'Wysoki kontrast',
    colors: {
      primary: '#003a8c', accent: '#c75000', link: '#0033cc', background: '#ffffff', surface: '#f2f2f2',
      text: '#000000', muted: '#333333', border: '#595959', headerBg: '#ffffff', headerText: '#000000',
      navBg: '#000000', navText: '#ffffff', footerBg: '#000000', footerText: '#ffffff',
      bannerText: '#ffffff', bannerOverlay: 'rgba(0, 0, 0, 0.88)',
    },
    // hand-set dark palette: every pair at least 7:1 (WCAG AAA)
    scheme: {
      alternate: {
        primary: '#ffd60a', accent: '#ffd60a', link: '#9ecbff', background: '#000000', surface: '#141414',
        text: '#ffffff', muted: '#d6d6d6', border: '#a6a6a6', headerBg: '#000000', headerText: '#ffffff',
        navBg: '#141414', navText: '#ffffff', footerBg: '#000000', footerText: '#ffffff',
        bannerText: '#ffffff', bannerOverlay: 'rgba(0, 0, 0, 0.9)',
      },
    },
    typography: { body: 'source-sans-3', headings: 'source-sans-3', baseSize: 20, headingWeight: 700, lineHeight: 1.7 },
    shape: { radius: 4, buttons: 'rounded', shadow: 'none', density: 'spacious' },
    header: { variant: 'classic', logoHeight: 44, sticky: false, megaMenu: false, accentBar: true },
    home: { banner: 'plain', order: ['header', 'search', 'banner', 'communities', 'recent'], recent: 'list', communities: 'list', search: 'large' },
    results: { layout: 'list', columns: 2, filters: 'left', thumbnails: false },
    item: { layout: 'classic' },
    footer: { variant: 'default' },
  },
  lab: {
    name: 'Laboratorium otwartej nauki',
    colors: {
      primary: '#00796b', accent: '#ff7043', link: '#00695c', background: '#f6f9f9', surface: '#ffffff',
      text: '#14262a', muted: '#4f6468', border: '#d4e2e3', headerBg: '#0f2a2e', headerText: '#e0f2f1',
      navBg: '#ffffff', navText: '#14262a', footerBg: '#0f2a2e', footerText: '#b2dfdb',
      bannerText: '#ffffff', bannerOverlay: 'rgba(0, 77, 64, 0.82)',
    },
    scheme: { default: 'system' },
    typography: { body: 'ibm-plex-sans', headings: 'jetbrains-mono', baseSize: 15, headingWeight: 600, headingSpacing: -0.02, lineHeight: 1.6 },
    shape: { radius: 6, buttons: 'rounded', shadow: 'none', density: 'compact' },
    layout: { width: 'wide' },
    header: { variant: 'compact', logoHeight: 32, sticky: true, megaMenu: false, accentBar: true },
    home: { banner: 'image', order: ['header', 'search', 'banner', 'recent', 'communities'], recent: 'list', communities: 'cards', search: 'large' },
    results: { layout: 'compact', columns: 3, filters: 'left', thumbnails: false },
    item: { layout: 'reversed' },
    footer: { variant: 'dark' },
  },
  avantgarde: {
    name: 'Awangarda',
    colors: {
      primary: '#d6006f', accent: '#00a896', link: '#b0005b', background: '#fff8ef', surface: '#ffffff',
      text: '#1b1020', muted: '#5e4f63', border: '#efdfd0', headerBg: '#1b1020', headerText: '#fff8ef',
      navBg: '#1b1020', navText: '#fff8ef', footerBg: '#d6006f', footerText: '#ffffff',
      bannerText: '#ffffff', bannerOverlay: 'rgba(214, 0, 111, 0.85)',
    },
    typography: { body: 'inter', headings: 'fraunces', baseSize: 16, headingWeight: 900, headingSpacing: -0.03, lineHeight: 1.55 },
    shape: { radius: 24, buttons: 'pill', shadow: 'strong', density: 'normal' },
    layout: { width: 'full' },
    header: { variant: 'side', logoHeight: 52, sticky: false, megaMenu: false, accentBar: false },
    home: { banner: 'split', order: ['banner', 'recent', 'communities', 'search'], recent: 'scroller', communities: 'cards', search: 'standard' },
    results: { layout: 'gallery', columns: 3, filters: 'right', thumbnails: true },
    item: { layout: 'hero' },
    footer: { variant: 'centered' },
  },
  editorial: {
    name: 'Redakcyjny',
    colors: {
      primary: '#c4001a', accent: '#c4001a', link: '#9e0015', background: '#faf9f6', surface: '#f1efe9',
      text: '#121212', muted: '#5a5a5a', border: '#d6d3cb', headerBg: '#faf9f6', headerText: '#121212',
      navBg: '#121212', navText: '#faf9f6', footerBg: '#121212', footerText: '#d6d3cb',
      bannerText: '#121212', bannerOverlay: 'rgba(250, 249, 246, 0.9)',
    },
    typography: { body: 'noto-serif', headings: 'playfair-display', baseSize: 17, headingWeight: 800, headingSpacing: -0.01, lineHeight: 1.6 },
    shape: { radius: 0, buttons: 'square', shadow: 'none', density: 'compact' },
    header: { variant: 'centered', logoHeight: 72, sticky: false, megaMenu: true, accentBar: true },
    home: { banner: 'none', order: ['header', 'recent', 'search', 'communities'], recent: 'cards', communities: 'list', search: 'standard' },
    results: { layout: 'list', columns: 3, filters: 'top', thumbnails: true },
    item: { layout: 'classic' },
    footer: { variant: 'default' },
  },
};

export const PRESETS: Preset[] = Object.entries(PARTIALS).map(([id, partial]) => {
  const { theme, errors } = validateTheme({ ...partial, preset: id });
  if (errors.length) {
    // A programming error in this file; surfaced by the unit tests.
    throw new Error(`preset ${id}: ${errors.join('; ')}`);
  }
  return { id, theme };
});

export const presetById = (id: string): Preset | undefined => PRESETS.find((p) => p.id === id);
