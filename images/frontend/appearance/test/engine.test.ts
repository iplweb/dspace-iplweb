// Unit tests of the appearance engine (theme schema, colours, custom CSS
// sanitiser, renderer, presets). Run: cd images/frontend/appearance && npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  contrast,
  isThemeColor,
  mix,
  parseColor,
  textOn,
  toHex,
} from '../../overlay/src/app/appearance/engine/color';
import {
  closestFont,
  FONTS,
  fontStack,
} from '../../overlay/src/app/appearance/engine/fonts';
import { PRESETS, presetById } from '../../overlay/src/app/appearance/engine/presets';
import {
  composeTheme,
  fontSetById,
  LAYOUTS,
  layoutById,
  matchFonts,
  matchLayout,
  matchPalette,
  matchQuickPick,
  PALETTES,
  paletteById,
  QUICK_PICKS,
  wireframe,
  withLayout,
  withPalette,
} from '../../overlay/src/app/appearance/engine/schemes';
import {
  defaultScheme,
  oppositeColors,
  otherMode,
  schemeColors,
} from '../../overlay/src/app/appearance/engine/palette';
import {
  contrastPairs,
  renderedModes,
  renderTheme,
} from '../../overlay/src/app/appearance/engine/render';
import {
  checkCustomCss,
  decodeCssEscapes,
} from '../../overlay/src/app/appearance/engine/sanitize';
import {
  cloneTheme,
  DEFAULT_THEME,
  HEADER_VARIANTS,
  HOME_SECTIONS,
  Theme,
  ThemeColors,
  ITEM_LAYOUTS,
  RESULT_LAYOUTS,
} from '../../overlay/src/app/appearance/engine/theme.model';
import {
  parseThemeJson,
  validateTheme,
} from '../../overlay/src/app/appearance/engine/validate';

describe('colours', () => {
  it('parses hex, rgb(a), hsl and names', () => {
    assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
    assert.equal(toHex(parseColor('#336699')!), '#336699');
    assert.equal(parseColor('rgba(0, 0, 0, 0.5)')!.a, 0.5);
    assert.equal(parseColor('rgb(10 20 30 / 50%)')!.a, 0.5);
    assert.equal(toHex(parseColor('hsl(0, 100%, 50%)')!), '#ff0000');
    assert.equal(toHex(parseColor('navy')!), '#000080');
    assert.equal(parseColor('url(x)'), null);
  });
  it('accepts only strict colour syntax in themes', () => {
    for (const ok of ['#abc', '#aabbcc', '#aabbccdd', 'rgb(1, 2, 3)', 'rgba(1, 2, 3, .5)', 'transparent']) {
      assert.ok(isThemeColor(ok), ok);
    }
    for (const bad of ['red', '#ggg', 'rgb(1,2,3);} body{x:y', 'url(javascript:alert(1))', 'expression(1)', '', 42]) {
      assert.ok(!isThemeColor(bad), String(bad));
    }
  });
  it('computes contrast and readable text', () => {
    assert.ok(Math.abs(contrast('#000', '#fff') - 21) < 0.01);
    assert.equal(textOn('#111111'), '#ffffff');
    assert.equal(textOn('#f8f9fa'), '#212529');
    assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
  });
});

describe('theme validation', () => {
  it('fills defaults for an empty object', () => {
    const { theme, errors } = validateTheme({});
    assert.deepEqual(errors, []);
    assert.deepEqual(theme, DEFAULT_THEME);
  });
  it('rejects bad values but keeps good ones', () => {
    const { theme, errors } = validateTheme({
      colors: { primary: '#ff0000', link: 'red; } body { display:none', bogus: '#fff' },
      header: { variant: 'side', logoHeight: 9999 },
      results: { layout: 'carousel', columns: 3 },
      typography: { body: 'comic-sans', headings: 'lora' },
      home: { order: ['recent', 'banner', 'recent', 'evil'] },
      extra: 1,
    });
    assert.equal(theme.colors.primary, '#ff0000');
    assert.equal(theme.colors.link, DEFAULT_THEME.colors.link);
    assert.equal(theme.header.variant, 'side');
    assert.equal(theme.header.logoHeight, 160);
    assert.equal(theme.results.layout, 'list');
    assert.equal(theme.typography.body, DEFAULT_THEME.typography.body);
    assert.equal(theme.typography.headings, 'lora');
    assert.deepEqual(theme.home.order, ['recent', 'banner', 'news']);
    for (const fragment of ['colors.link', 'colors.bogus', 'logoHeight', 'results.layout', 'typography.body', 'evil', 'extra']) {
      assert.ok(errors.some((e) => e.includes(fragment)), `expected an error about ${fragment}: ${errors.join(' | ')}`);
    }
  });
  it('shows the news section in themes stored before it existed', () => {
    // as stored before: no "news" in the order, no home.hidden
    const old = validateTheme({ home: { order: ['header', 'banner', 'search', 'communities', 'recent'] } });
    assert.deepEqual(old.errors, []);
    assert.deepEqual(old.theme.home.order, ['header', 'banner', 'search', 'news', 'communities', 'recent']);
    assert.deepEqual(old.theme.home.hidden, []);
    // no community list: after the search box; neither: last
    assert.deepEqual(validateTheme({ home: { order: ['banner', 'search', 'recent'] } }).theme.home.order,
      ['banner', 'search', 'news', 'recent']);
    assert.deepEqual(validateTheme({ home: { order: ['recent', 'banner'] } }).theme.home.order, ['recent', 'banner', 'news']);
    // old sections keep the old rule: not listed = hidden
    assert.deepEqual(old.theme.home.hidden, []);
    const noHeader = validateTheme({ home: { order: ['banner', 'communities'] } }).theme.home;
    assert.deepEqual(noHeader.order, ['banner', 'news', 'communities']);
    assert.deepEqual(noHeader.hidden, ['header', 'search', 'recent']);
    const css = renderTheme(old.theme).css;
    assert.match(css, /ds-iplweb-news-home \{ order: 4; \}/);
    assert.match(css, /ds-top-level-community-list \{ order: 5; \}/);
  });
  it('keeps the news section hidden when it was hidden on purpose', () => {
    const hidden = validateTheme({ home: { order: ['header', 'banner', 'search', 'communities', 'recent'], hidden: ['news'] } }).theme;
    assert.deepEqual(hidden.home.order, ['header', 'banner', 'search', 'communities', 'recent']);
    assert.deepEqual(hidden.home.hidden, ['news']);
    assert.match(renderTheme(hidden).css, /ds-iplweb-news-home \{ display: none !important; \}/);
    // saved and read back (stored JSON, a partial import over a draft)
    const again = parseThemeJson(JSON.stringify(hidden)).theme;
    assert.deepEqual(again.home, hidden.home);
    assert.deepEqual(validateTheme({ name: 'x' }, hidden).theme.home, hidden.home);
    // an order given without "hidden" (an older file) shows it again
    assert.ok(validateTheme({ home: { order: ['search'] } }, hidden).theme.home.order.includes('news'));
    // hidden is always what the order leaves out
    const moved = validateTheme({ home: { order: ['news', 'search'], hidden: ['news', 'bogus'] } });
    assert.deepEqual(moved.theme.home.order, ['news', 'search']);
    assert.deepEqual(moved.theme.home.hidden, ['header', 'banner', 'communities', 'recent']);
    assert.ok(moved.errors.some((e) => e.includes('bogus')));
  });
  it('treats non-objects and invalid JSON as no theme', () => {
    assert.equal(parseThemeJson('').theme, null);
    assert.equal(parseThemeJson('{oops').theme, null);
    assert.match(parseThemeJson('{oops').errors[0], /not valid JSON/);
    assert.ok(validateTheme([1, 2]).errors.length > 0);
  });
  it('drops custom CSS that fails the sanitiser', () => {
    const { theme, errors } = validateTheme({ customCss: 'a { background: url(javascript:alert(1)) }' });
    assert.equal(theme.customCss, '');
    assert.ok(errors.some((e) => e.startsWith('customCss')));
  });
});

describe('custom CSS sanitiser', () => {
  const bad = [
    'body { width: expression(alert(1)) }',
    'a { background: url("javascript:alert(1)") }',
    'a { background: url(\\6a avascript:alert(1)) }',
    'a { background: url(java/**/script:alert(1)) }',
    'a { -moz-binding: url(x.xml#xss) }',
    'a { behavior: url(x.htc) }',
    '</style><script>alert(1)</script>',
    '@import url(https://evil.example/x.css);',
    '@import "//evil.example/x.css";',
    'a { background: url(https://evil.example/track.png) }',
    'a { background: url(//evil.example/track.png) }',
    'a { background: url(/\\\\evil.example/x.png) }',
    'a { background: url(data:text/html,<script>) }',
  ];
  for (const css of bad) {
    it(`rejects ${css}`, () => {
      const r = checkCustomCss(css, false);
      assert.equal(r.ok, false);
      assert.equal(r.css, '');
    });
  }
  it('allows external resources only when enabled', () => {
    assert.equal(checkCustomCss('a { background: url(https://cdn.example/x.png) }', true).ok, true);
    assert.equal(checkCustomCss('body { width: expression(1) }', true).ok, false);
  });
  it('keeps ordinary CSS and escapes "<"', () => {
    const r = checkCustomCss('.x::before { content: "<b>"; } .y > .z { background: url(assets/a.png); color: #fff }', false);
    assert.equal(r.ok, true);
    assert.ok(!r.css.includes('<'));
    assert.ok(r.css.includes('url(assets/a.png)'));
    assert.equal(checkCustomCss('a { background: url(data:image/png;base64,AAAA) }', false).ok, true);
  });
  it('decodes CSS escapes', () => {
    assert.equal(decodeCssEscapes('\\6a avascript'), 'javascript');
    assert.equal(decodeCssEscapes('\\:x'), ':x');
  });
  it('limits the size', () => {
    assert.equal(checkCustomCss('a{}'.repeat(40000), false).ok, false);
  });
});

describe('renderer', () => {
  it('renders the default theme with variables and attributes', () => {
    const r = renderTheme(DEFAULT_THEME);
    assert.match(r.css, /--bs-primary: #43515f;/);
    assert.match(r.css, /--ds-header-bg: #ffffff;/);
    assert.equal(r.attrs['data-ap-header'], 'classic');
    assert.equal(r.attrs['data-bs-theme'], 'light');
    assert.deepEqual(r.fontLinks, ['assets/appearance/fonts/nunito.css']);
    assert.ok(!r.css.includes('undefined') && !r.css.includes('NaN'), 'no undefined/NaN in CSS');
  });
  it('emits only the selected variants', () => {
    const side = renderTheme(validateTheme({ header: { variant: 'side' } }).theme).css;
    assert.match(side, /data-ap-header="side"/);
    assert.doesNotMatch(side, /data-ap-header="bottom"/);
  });
  it('never lets "</style" through custom CSS', () => {
    const { theme } = validateTheme({ customCss: '.a::after { content: "</p>" }' });
    const r = renderTheme(theme);
    assert.ok(!/<\//.test(r.css));
  });
  it('renders every variant combination without undefined values', () => {
    for (const variant of HEADER_VARIANTS) {
      for (const layout of RESULT_LAYOUTS) {
        for (const item of ITEM_LAYOUTS) {
          const { theme } = validateTheme({ header: { variant, megaMenu: true, sticky: true }, results: { layout }, item: { layout: item } });
          const css = renderTheme(theme).css;
          assert.ok(!/undefined|NaN|\[object/.test(css), `${variant}/${layout}/${item}`);
          // balanced braces = no fragment cut in half
          assert.equal((css.match(/{/g) ?? []).length, (css.match(/}/g) ?? []).length, `${variant}/${layout}/${item}`);
        }
      }
    }
  });
  it('warns about poor contrast', () => {
    const { theme } = validateTheme({ colors: { text: '#eeeeee', background: '#ffffff' } });
    assert.ok(renderTheme(theme).warnings.some((w) => w.endsWith('for text')));
  });
});

describe('presets', () => {
  it('has sixteen valid, distinct presets, without contrast warnings in either mode', () => {
    assert.equal(PRESETS.length, 16);
    for (const id of ['journal', 'heritage', 'brutalist', 'nordic', 'accessible', 'lab', 'avantgarde', 'editorial']) {
      assert.ok(PRESETS.some((p) => p.id === id), id);
    }
    const looks = new Set(PRESETS.map((p) => JSON.stringify([p.theme.colors.primary, p.theme.header.variant, p.theme.results.layout])));
    assert.equal(looks.size, PRESETS.length);
    for (const p of PRESETS) {
      assert.deepEqual(validateTheme(p.theme).errors, [], p.id);
      const r = renderTheme(p.theme);
      assert.ok(r.css.length > 1000, p.id);
      assert.deepEqual(r.warnings, [], `${p.id}: ${r.warnings.join('; ')}`);
    }
  });
});

describe('fonts', () => {
  it('maps font names to bundled fonts', () => {
    assert.equal(closestFont('"Helvetica Neue", Arial, sans-serif'), 'inter');
    assert.equal(closestFont("'Lora', serif"), 'lora');
    assert.equal(closestFont('Georgia, serif'), 'source-serif-4');
    assert.equal(closestFont('"Some Unknown Face", serif'), 'source-serif-4');
    assert.equal(closestFont('"Some Unknown Face"'), null);
    assert.match(fontStack('inter'), /^"Inter Variable", /);
  });
  it('lists every font package in package.json (installed at build time)', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));
    for (const f of FONTS.filter((x) => x.pkg)) {
      const at = f.pkg.lastIndexOf('@');
      assert.equal(pkg.dependencies[f.pkg.slice(0, at)], f.pkg.slice(at + 1), f.pkg);
    }
  });
});

describe('derived palettes', () => {
  it('derives readable light and dark palettes from one colour', async () => {
    const { derivePalette } = await import('../../overlay/src/app/appearance/engine/palette');
    for (const primary of ['#1f3a5f', '#ffcc00', '#e91e63', '#00897b', '#777777']) {
      for (const mode of ['light', 'dark'] as const) {
        const colors = derivePalette(primary, mode);
        const { theme, errors } = validateTheme({ mode, colors });
        assert.deepEqual(errors, [], `${primary} ${mode}`);
        assert.deepEqual(renderTheme(theme).warnings, [], `${primary} ${mode}`);
      }
    }
  });
});

/** The colour pairs visitors read, with the minimum ratio for each. */
function readablePairs(c: ThemeColors): [string, number, number][] {
  return [
    ['text', contrast(c.text, c.background), 4.5],
    ['muted', contrast(c.muted, c.background), 4.5],
    ['link', contrast(c.link, c.background), 4.5],
    ['header', contrast(c.headerText, c.headerBg), 4.5],
    ['nav', contrast(c.navText, c.navBg), 4.5],
    ['footer', contrast(c.footerText, c.footerBg), 4.5],
    ['primary', contrast(c.primary, c.background), 3],
  ];
}

describe('light/dark switch', () => {
  const themeOf = (input: unknown): Theme => validateTheme(input).theme;

  it('accepts themes saved before the switch existed', () => {
    const old = { ...JSON.parse(JSON.stringify(PRESETS.find((p) => p.id === 'gallery').theme)) };
    delete old.scheme;
    const { theme, errors } = validateTheme(old);
    assert.deepEqual(errors, []);
    assert.deepEqual(theme.scheme, { default: 'theme', toggle: true, alternate: {} });
    assert.equal(defaultScheme(theme), 'dark');
    assert.equal(renderTheme(theme).attrs['data-bs-theme'], 'dark');
  });
  it('validates the scheme settings', () => {
    const { theme, errors } = validateTheme({
      scheme: { default: 'sepia', toggle: 'yes', alternate: { background: '#000', text: 'white; }', bogus: '#fff' } },
    });
    assert.equal(theme.scheme.default, 'theme');
    assert.equal(theme.scheme.toggle, true);
    assert.deepEqual(theme.scheme.alternate, { background: '#000' });
    for (const fragment of ['scheme.default', 'scheme.toggle', 'scheme.alternate.text', 'scheme.alternate.bogus']) {
      assert.ok(errors.some((e) => e.includes(fragment)), `expected an error about ${fragment}: ${errors.join(' | ')}`);
    }
    assert.ok(validateTheme({ scheme: { alternate: [] } }).errors.some((e) => e.startsWith('scheme.alternate')));
  });
  it('renders both modes, each scoped without raising specificity', () => {
    const r = renderTheme(DEFAULT_THEME);
    assert.match(r.css, /html:root:where\(\[data-bs-theme="light"\]\) \{/);
    assert.match(r.css, /html:root:where\(\[data-bs-theme="dark"\]\) \{/);
    assert.match(r.css, /color-scheme: dark;/);
    assert.equal(r.attrs['data-ap-scheme'], 'light');
    assert.equal(r.attrs['data-ap-toggle'], '');
    assert.equal((r.css.match(/{/g) ?? []).length, (r.css.match(/}/g) ?? []).length);
  });
  it('renders one mode when visitors cannot switch', () => {
    const fixed = themeOf({ scheme: { toggle: false } });
    assert.deepEqual(renderedModes(fixed), ['light']);
    const r = renderTheme(fixed);
    assert.doesNotMatch(r.css, /data-bs-theme="dark"/);
    assert.equal(r.attrs['data-ap-toggle'], undefined);
    const forcedDark = themeOf({ scheme: { toggle: false, default: 'dark' } });
    assert.deepEqual(renderedModes(forcedDark), ['dark']);
    assert.equal(renderTheme(forcedDark).attrs['data-bs-theme'], 'dark');
    // following the device needs both, whatever the switch
    assert.deepEqual(renderedModes(themeOf({ scheme: { toggle: false, default: 'system' } })), ['light', 'dark']);
    assert.equal(renderTheme(themeOf({ scheme: { default: 'system' } })).attrs['data-ap-scheme'], 'system');
  });
  it('derives a readable opposite palette for every preset', () => {
    for (const p of PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        for (const [what, ratio, min] of readablePairs(schemeColors(p.theme, mode))) {
          assert.ok(ratio >= min, `${p.id} ${mode} ${what}: ${ratio.toFixed(2)} < ${min}`);
        }
      }
      assert.ok(renderTheme(p.theme).warnings.length === 0, p.id);
    }
  });
  it('derives readable opposites from palettes derived from one colour', async () => {
    const { derivePalette } = await import('../../overlay/src/app/appearance/engine/palette');
    for (const primary of ['#1f3a5f', '#ffcc00', '#e91e63', '#00897b', '#777777', '#000000', '#ffffff']) {
      for (const mode of ['light', 'dark'] as const) {
        const opposite = oppositeColors(derivePalette(primary, mode), mode);
        for (const [what, ratio, min] of readablePairs(opposite)) {
          assert.ok(ratio >= min, `${primary} ${mode}->${otherMode(mode)} ${what}: ${ratio.toFixed(2)} < ${min}`);
        }
        const { theme } = validateTheme({ mode, colors: derivePalette(primary, mode) });
        assert.deepEqual(renderTheme(theme).warnings, [], `${primary} ${mode}`);
      }
    }
  });
  it('keeps hand-set colours of the opposite mode', () => {
    const theme = themeOf({ scheme: { alternate: { link: '#ffcc00' } } });
    assert.equal(schemeColors(theme, 'dark').link, '#ffcc00');
    assert.equal(schemeColors(theme, 'light'), theme.colors);
  });
  it('keeps the high-contrast preset at WCAG AAA (7:1) in both modes', () => {
    const p = PRESETS.find((x) => x.id === 'accessible');
    for (const mode of ['light', 'dark'] as const) {
      const c = schemeColors(p.theme, mode);
      for (const [what, ratio] of readablePairs(c).filter(([w]) => w !== 'primary')) {
        assert.ok(ratio >= 7, `${mode} ${what}: ${ratio.toFixed(2)}`);
      }
    }
  });
});

/**
 * Every text/background pair the colour CSS produces, in both modes, must
 * reach WCAG AA (4.5:1 text, 3:1 icons and UI parts); the high-contrast
 * preset AAA (7:1 and 4.5:1). Lists all failures at once.
 */
function contrastFailures(theme: Theme, label: string, aaa = false): string[] {
  const out: string[] = [];
  for (const mode of ['light', 'dark'] as const) {
    for (const p of contrastPairs(theme, mode)) {
      const min = aaa ? (p.min >= 4.5 ? 7 : 4.5) : p.min;
      if (p.ratio < min) out.push(`${label} ${mode}: ${p.what} ${p.fg} on ${p.bg} = ${p.ratio.toFixed(2)} < ${min}`);
    }
  }
  return out;
}

describe('contrast of every rendered colour pair', () => {
  it('lists the pairs the CSS paints, tables and statistics included', () => {
    const whats = contrastPairs(DEFAULT_THEME, 'dark').map((p) => p.what);
    for (const what of ['text', 'table stripes', 'table rows (hover)', 'text on surfaces (facets, table head, breadcrumbs, input addons)',
      'primary buttons (hover)', 'badges (info)', 'footer text', 'banner text', 'form placeholders', 'menu headings, e-mail in the user menu']) {
      assert.ok(whats.includes(what), what);
    }
  });
  it('passes for every preset in both modes (AAA for the high-contrast one)', () => {
    const failures = PRESETS.flatMap((p) => contrastFailures(p.theme, p.id, p.id === 'accessible'));
    assert.deepEqual(failures, []);
  });
  it('passes for palettes derived from one colour and their opposites', async () => {
    const { derivePalette } = await import('../../overlay/src/app/appearance/engine/palette');
    const failures: string[] = [];
    for (const primary of ['#1f3a5f', '#ffcc00', '#e91e63', '#00897b', '#777777', '#000000', '#ffffff', '#7cc0ff']) {
      for (const mode of ['light', 'dark'] as const) {
        const { theme } = validateTheme({ mode, colors: derivePalette(primary, mode) });
        failures.push(...contrastFailures(theme, `${primary} from ${mode}`));
      }
    }
    assert.deepEqual(failures, []);
  });
  it('paints tables from the palette: no white rows under light text', () => {
    for (const p of PRESETS) {
      const css = renderTheme(p.theme).css;
      for (const mode of renderedModes(p.theme)) {
        const block = css.split('\n').filter((l) => l.includes(`[data-bs-theme="${mode}"]) .table {`)).join('');
        assert.match(block, /--bs-table-accent-bg: transparent;/, `${p.id} ${mode}`);
        assert.match(block, /--bs-table-bg: transparent;/, `${p.id} ${mode}`);
      }
    }
  });
});

describe('two stages: layout schemes, palettes, font sets', () => {
  it('has 10-13 distinct layouts and 12-16 distinct palettes with known font sets', () => {
    assert.ok(LAYOUTS.length >= 10 && LAYOUTS.length <= 13, `${LAYOUTS.length} layouts`);
    assert.ok(PALETTES.length >= 12 && PALETTES.length <= 16, `${PALETTES.length} palettes`);
    assert.equal(new Set(LAYOUTS.map((l) => JSON.stringify(l.parts))).size, LAYOUTS.length);
    assert.equal(new Set(PALETTES.map((p) => JSON.stringify(p.colors))).size, PALETTES.length);
    for (const p of PALETTES) assert.ok(fontSetById(p.fonts), `${p.id} suggests ${p.fonts}`);
    assert.equal(new Set(LAYOUTS.map((l) => JSON.stringify(wireframe(l.parts)))).size, LAYOUTS.length, 'distinct thumbnails');
  });
  it('validates every layout × palette and passes contrast in both modes', () => {
    const failures: string[] = [];
    for (const layout of LAYOUTS) {
      for (const palette of PALETTES) {
        const theme = composeTheme(layout.id, palette.id);
        assert.deepEqual(validateTheme(theme).errors, [], `${layout.id} + ${palette.id}`);
        assert.deepEqual(renderTheme(theme).warnings, [], `${layout.id} + ${palette.id}`);
        failures.push(...contrastFailures(theme, `${layout.id} + ${palette.id}`, palette.id === 'accessible'));
      }
    }
    assert.deepEqual(failures, []);
  });
  it('builds the sixteen ready-made sets from the three parts and recognises them', () => {
    assert.equal(QUICK_PICKS.length, 16);
    for (const pick of QUICK_PICKS) {
      const theme = presetById(pick.id).theme;
      assert.equal(matchLayout(theme), pick.layout, pick.id);
      assert.equal(matchPalette(theme), pick.palette, pick.id);
      assert.equal(matchFonts(theme), pick.fonts, pick.id);
      assert.equal(matchQuickPick(theme), pick.id);
    }
  });
  it('recognises themes saved before the two stages, or calls them custom', () => {
    // as stored by the previous version: no scheme group, the preset's values
    const old = JSON.parse(JSON.stringify(presetById('night').theme));
    delete old.scheme;
    const theme = validateTheme(old).theme;
    assert.equal(matchLayout(theme), 'bottom');
    assert.equal(matchPalette(theme), 'night');
    assert.equal(matchFonts(theme), 'night');
    const tweaked = validateTheme({ ...old, header: { ...old.header, logoHeight: 50 }, colors: { ...old.colors, primary: '#ff0000' } }).theme;
    assert.equal(matchLayout(tweaked), null);
    assert.equal(matchPalette(tweaked), null);
    assert.equal(matchQuickPick(tweaked), null);
  });
  it('puts the news section in every layout and recognises themes stored before it', () => {
    for (const layout of LAYOUTS) {
      assert.ok(layout.parts.home.order.includes('news'), layout.id);
      assert.deepEqual(layout.parts.home.hidden, HOME_SECTIONS.filter((s) => !layout.parts.home.order.includes(s)), layout.id);
    }
    for (const pick of QUICK_PICKS) {
      const old = JSON.parse(JSON.stringify(presetById(pick.id).theme));
      old.home.order = old.home.order.filter((s: string) => s !== 'news');
      delete old.home.hidden;
      const theme = validateTheme(old).theme;
      assert.ok(theme.home.order.includes('news'), pick.id);
      assert.equal(matchLayout(theme), pick.layout, pick.id);
      assert.equal(matchQuickPick(theme), pick.id);
    }
  });
  it('changes one stage and keeps the others', () => {
    const base = { ...presetById('night').theme, customCss: '.x { color: red; }' };
    const t = withLayout(base, layoutById('gallery'));
    assert.equal(matchLayout(t), 'gallery');
    assert.equal(matchPalette(t), 'night');
    assert.equal(t.customCss, '.x { color: red; }');
    const u = withPalette(t, paletteById('accessible'));
    assert.equal(matchLayout(u), 'gallery');
    assert.equal(matchPalette(u), 'accessible');
    assert.equal(matchFonts(u), 'night');
  });
  it('draws thumbnails inside the frame', () => {
    for (const l of LAYOUTS) {
      const boxes = wireframe(l.parts);
      assert.ok(boxes.length > 5, l.id);
      for (const b of boxes) {
        assert.ok(b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 && b.x + b.w <= 120.01 && b.y + b.h <= 80.01, `${l.id} ${JSON.stringify(b)}`);
      }
    }
  });
});

describe('admin sidebar', () => {
  const styles = ['theme', 'neutral', 'dark', 'dspace'] as const;
  it('reads themes saved before the setting as "theme" (derived from the palette)', () => {
    const stored = { ...cloneTheme(DEFAULT_THEME) } as Record<string, unknown>;
    delete stored.admin;
    const { theme, errors } = validateTheme(stored);
    assert.deepEqual(errors, []);
    assert.equal(theme.admin.sidebar, 'theme');
    assert.equal(validateTheme({}).theme.admin.sidebar, 'theme');
  });
  it('validates the style and the custom colours', () => {
    const { theme, errors } = validateTheme({ admin: { sidebar: 'pink', bg: 'url(x)', text: '#fff', extra: 1 } });
    assert.equal(theme.admin.sidebar, 'theme');
    assert.equal(theme.admin.bg, DEFAULT_THEME.admin.bg);
    assert.equal(theme.admin.text, '#fff');
    assert.equal(errors.length, 3, errors.join('; '));
  });
  it('lists every state of the sidebar among the contrast pairs', () => {
    const whats = contrastPairs(DEFAULT_THEME, 'light').map((p) => p.what);
    for (const what of ['admin sidebar text', 'admin sidebar icons', 'admin sidebar (hover)', 'admin sidebar open section',
      'admin sidebar (current page)', 'admin sidebar current page marker', 'admin sidebar focus ring', 'admin sidebar title']) {
      assert.ok(whats.includes(what), what);
    }
  });
  it('passes contrast for every derived style × palette in both modes (AAA for the high-contrast one)', () => {
    const failures: string[] = [];
    for (const sidebar of styles) {
      for (const palette of PALETTES) {
        const theme = composeTheme('classic', palette.id);
        theme.admin.sidebar = sidebar;
        failures.push(...contrastFailures(theme, `${sidebar} + ${palette.id}`, palette.id === 'accessible')
          .filter((f) => f.includes('admin sidebar')));
      }
    }
    assert.deepEqual(failures, []);
  });
  it('is calm by default: the theme style is light in light mode and dark in dark mode', () => {
    const css = renderTheme(DEFAULT_THEME).css;
    assert.match(css, /nav#admin-sidebar:not\(#ap-admin\) \{ background-color: #f8f9fa;/);
    assert.match(css, /\[data-bs-theme="dark"\]\) nav#admin-sidebar:not\(#ap-admin\) \{ background-color: #/);
    // the expanded section's animated inline background is overridden
    assert.match(css, /div\.expanded:has\(> a\[aria-haspopup="menu"\]\) \{ background-color: [^;]+ !important; \}/);
  });
  it('warns when custom colours do not read', () => {
    const { theme } = validateTheme({ admin: { sidebar: 'custom', bg: '#777777', text: '#888888', accent: '#7a7a7a' } });
    assert.ok(renderTheme(theme).warnings.some((w) => w.includes('admin sidebar text')));
    const ok = validateTheme({ admin: { sidebar: 'custom', bg: '#102a43', text: '#f0f4f8', accent: '#ffb020' } }).theme;
    assert.deepEqual(renderTheme(ok).warnings, []);
  });
});

describe('browse indexes', () => {
  it('lists browse values evenly and keeps them out of the cards and gallery layouts', () => {
    for (const layout of ['list', 'cards', 'gallery', 'compact'] as const) {
      const theme = cloneTheme(DEFAULT_THEME);
      theme.results.layout = layout;
      const css = renderTheme(theme).css;
      assert.match(css, /:has\(> li ds-browse-entry-list-element\) \{ columns: /, layout);
      // result rules only touch the list of objects: not browse values, not the page-size drop-down
      const results = css.split('\n').filter((l) => /ds-browse-by\) ds-object-list ul/.test(l));
      assert.ok(results.length > 0, layout);
      for (const line of results) {
        assert.match(line, /ul\.list-unstyled\[data-test="objects"\]:not\(:has\(> li ds-browse-entry-list-element\)\)/, layout);
      }
    }
  });
});
