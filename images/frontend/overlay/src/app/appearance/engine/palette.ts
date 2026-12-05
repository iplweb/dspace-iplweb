// dspace-iplweb appearance: a complete palette derived from one main colour
// ("derive from the main colour" in the designer).
import {
  darken,
  lighten,
  mix,
  readableOn,
  rotateHue,
  textOn,
  withAlpha,
} from './color';
import { ThemeColors } from './theme.model';

export function derivePalette(primary: string, mode: 'light' | 'dark'): ThemeColors {
  if (mode === 'dark') {
    const background = mix(primary, '#000000', 0.88);
    const text = '#e8eaed';
    const main = readableOn(lighten(primary, 0.15), background, 3);
    const headerBg = darken(background, 0.35);
    return {
      primary: main,
      accent: readableOn(rotateHue(main, 150), background, 3),
      link: readableOn(lighten(primary, 0.35), background),
      background,
      surface: lighten(background, 0.06),
      text,
      muted: mix(text, background, 0.35),
      border: lighten(background, 0.16),
      headerBg,
      headerText: text,
      navBg: lighten(background, 0.04),
      navText: text,
      footerBg: headerBg,
      footerText: mix(text, headerBg, 0.25),
      bannerText: '#ffffff',
      bannerOverlay: withAlpha(darken(primary, 0.7), 0.7),
    };
  }
  const background = '#ffffff';
  const text = mix(darken(primary, 0.75), '#1d2228', 0.5);
  const main = readableOn(primary, background, 3);
  const footerBg = darken(primary, 0.45);
  return {
    primary: main,
    accent: readableOn(rotateHue(primary, 150), background, 2.5),
    link: readableOn(primary, background),
    background,
    surface: mix(primary, '#ffffff', 0.95),
    text,
    muted: mix(text, background, 0.4),
    border: mix(primary, '#ffffff', 0.85),
    headerBg: '#ffffff',
    headerText: readableOn(darken(primary, 0.15), '#ffffff'),
    navBg: main,
    navText: textOn(main),
    footerBg,
    footerText: textOn(footerBg, '#1d2228', '#eef1f4'),
    bannerText: '#ffffff',
    bannerOverlay: withAlpha(darken(primary, 0.5), 0.72),
  };
}
