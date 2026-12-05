// dspace-iplweb appearance: the designer (/admin/appearance). A full-screen
// page: a panel with the wizard steps on the left, the live site in a frame
// on the right (desktop / tablet / mobile width). Every change is rendered by
// the same engine as the public site and posted to the frame; visitors see
// nothing until "Publish". Documentation: docs/appearance.md.
import {
  NgTemplateOutlet,
} from '@angular/common';
import {
  HttpClient,
  HttpErrorResponse,
} from '@angular/common/http';
import {
  ChangeDetectorRef,
  Component,
  DOCUMENT,
  ElementRef,
  HostListener,
  inject,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  ViewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  DomSanitizer,
  SafeResourceUrl,
} from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { AuthService } from '@dspace/core/auth/auth.service';
import { NotificationsService } from '@dspace/core/notification-system/notifications.service';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';
import {
  firstValueFrom,
  Subscription,
} from 'rxjs';

import {
  AppearanceService,
  PreviewMessage,
} from '../appearance.service';
import {
  isThemeColor,
  parseColor,
  toHex,
  withAlpha,
} from '../engine/color';
import {
  FONTS,
  fontStack,
  fontStylesheet,
} from '../engine/fonts';
import {
  derivePalette,
  schemeColors,
} from '../engine/palette';
import {
  Preset,
  PRESETS,
} from '../engine/presets';
import {
  AdminColors,
  adminColors,
} from '../engine/admin';
import { renderTheme } from '../engine/render';
import {
  FONT_SETS,
  FontSet,
  fontSetById,
  LAYOUTS,
  LayoutScheme,
  matchFonts,
  matchLayout,
  matchPalette,
  matchQuickPick,
  Palette,
  paletteById,
  PALETTES,
  QUICK_PICKS,
  WireBox,
  wireframe,
  withFonts,
  withLayout,
  withPalette,
} from '../engine/schemes';
import { checkCustomCss } from '../engine/sanitize';
import {
  ADMIN_SIDEBAR_STYLES,
  BANNER_STYLES,
  BUTTON_STYLES,
  cloneTheme,
  COMMUNITY_STYLES,
  DEFAULT_THEME,
  DENSITIES,
  FILTER_POSITIONS,
  FOOTER_VARIANTS,
  HEADER_VARIANTS,
  HEADING_CASES,
  hiddenSections,
  HOME_SECTIONS,
  HomeSection,
  ITEM_LAYOUTS,
  Mode,
  MODES,
  RECENT_STYLES,
  RESULT_LAYOUTS,
  SCHEME_DEFAULTS,
  SEARCH_STYLES,
  SHADOWS,
  Theme,
  ThemeColors,
  WIDTHS,
} from '../engine/theme.model';
import {
  parseThemeJson,
  validateTheme,
} from '../engine/validate';
import {
  AppearanceStoreService,
  HistoryEntry,
} from './appearance-store.service';
import { CssEditorComponent } from './css-editor.component';

interface Step {
  id: string;
  icon: string;
  /** heading the step is listed under in the rail (none for the first step) */
  stage?: 'layout' | 'colors' | 'more';
  /** page shown in the preview when the step is opened */
  preview?: 'home' | 'search' | 'item';
}

interface Choice {
  value: string;
  icon: string;
}

interface ImitateResponse {
  ok: boolean;
  error?: string;
  url?: string;
  proposal?: Record<string, unknown>;
  found?: { title: string, colors: { color: string, count: number }[], roles: Record<string, string>, fonts: string[], radius: number | null };
  notes?: string[];
}

const DRAFT_KEY = 'dspace-appearance-draft';
const DEVICES = { desktop: '100%', tablet: '820px', mobile: '390px' };

// Two stages: the page layout (and its details), then colours and fonts.
export const STEPS: Step[] = [
  { id: 'style', icon: 'fa-wand-magic-sparkles', preview: 'home' },
  { id: 'layout', icon: 'fa-table-columns', preview: 'home', stage: 'layout' },
  { id: 'header', icon: 'fa-bars', preview: 'home', stage: 'layout' },
  { id: 'home', icon: 'fa-house', preview: 'home', stage: 'layout' },
  { id: 'results', icon: 'fa-table-cells-large', preview: 'search', stage: 'layout' },
  { id: 'item', icon: 'fa-file-lines', preview: 'item', stage: 'layout' },
  { id: 'footer', icon: 'fa-window-minimize', preview: 'home', stage: 'layout' },
  { id: 'shape', icon: 'fa-shapes', preview: 'search', stage: 'layout' },
  { id: 'colors', icon: 'fa-palette', preview: 'home', stage: 'colors' },
  { id: 'fonts', icon: 'fa-font', preview: 'home', stage: 'colors' },
  { id: 'admin', icon: 'fa-user-gear', stage: 'colors' },
  { id: 'css', icon: 'fa-code', stage: 'more' },
  { id: 'imitate', icon: 'fa-eye-dropper', stage: 'more' },
  { id: 'history', icon: 'fa-clock-rotate-left', stage: 'more' },
];

/** A palette as shown in the designer: its colours in both modes. */
interface PaletteCard {
  palette: Palette;
  modes: { mode: Mode, colors: ThemeColors }[];
}

const ICONS: Record<string, Record<string, string>> = {
  header: { classic: 'fa-window-maximize', centered: 'fa-align-center', compact: 'fa-grip-lines', side: 'fa-table-columns', bottom: 'fa-mobile-screen-button', overlay: 'fa-image' },
  banner: { image: 'fa-image', tall: 'fa-panorama', split: 'fa-table-columns', plain: 'fa-square', none: 'fa-ban' },
  recent: { list: 'fa-list', cards: 'fa-table-cells-large', scroller: 'fa-arrows-left-right' },
  communities: { list: 'fa-list', cards: 'fa-table-cells-large' },
  search: { standard: 'fa-magnifying-glass', large: 'fa-magnifying-glass-plus' },
  adminSidebar: { theme: 'fa-palette', neutral: 'fa-circle-half-stroke', dark: 'fa-moon', dspace: 'fa-d', custom: 'fa-sliders' },
  results: { list: 'fa-list', compact: 'fa-bars', cards: 'fa-table-cells-large', gallery: 'fa-images' },
  filters: { left: 'fa-arrow-left', right: 'fa-arrow-right', top: 'fa-arrow-up', hidden: 'fa-eye-slash' },
  item: { classic: 'fa-table-columns', hero: 'fa-image', wide: 'fa-left-right', reading: 'fa-book-open', reversed: 'fa-right-left' },
  footer: { default: 'fa-window-minimize', minimal: 'fa-minus', centered: 'fa-align-center', dark: 'fa-moon', light: 'fa-sun' },
  width: { narrow: 'fa-compress', standard: 'fa-square', wide: 'fa-expand', full: 'fa-arrows-left-right-to-line' },
  buttons: { rounded: 'fa-square', pill: 'fa-capsules', square: 'fa-stop' },
  shadow: { none: 'fa-circle', soft: 'fa-cloud', strong: 'fa-clone' },
  density: { compact: 'fa-compress', normal: 'fa-grip', spacious: 'fa-expand' },
  headingCase: { 'none': 'fa-font', 'uppercase': 'fa-a', 'small-caps': 'fa-text-height' },
};

const choices = (group: string, values: readonly string[]): Choice[] =>
  values.map((value) => ({ value, icon: ICONS[group]?.[value] ?? 'fa-circle' }));

@Component({
  selector: 'ds-appearance-designer',
  templateUrl: './appearance-designer.component.html',
  styleUrls: ['./appearance-designer.component.scss'],
  imports: [
    CssEditorComponent,
    FormsModule,
    NgTemplateOutlet,
    RouterLink,
    TranslateModule,
  ],
})
export class AppearanceDesignerComponent implements OnInit, OnDestroy {
  @ViewChild('frame') frame: ElementRef<HTMLIFrameElement>;

  readonly steps = STEPS;
  readonly presets: Preset[] = PRESETS;
  readonly fonts = FONTS;
  readonly colorKeys = Object.keys(DEFAULT_THEME.colors) as (keyof ThemeColors)[];
  readonly options = {
    header: choices('header', HEADER_VARIANTS),
    banner: choices('banner', BANNER_STYLES),
    recent: choices('recent', RECENT_STYLES),
    communities: choices('communities', COMMUNITY_STYLES),
    search: choices('search', SEARCH_STYLES),
    results: choices('results', RESULT_LAYOUTS),
    filters: choices('filters', FILTER_POSITIONS),
    item: choices('item', ITEM_LAYOUTS),
    footer: choices('footer', FOOTER_VARIANTS),
    width: choices('width', WIDTHS),
    buttons: choices('buttons', BUTTON_STYLES),
    shadow: choices('shadow', SHADOWS),
    density: choices('density', DENSITIES),
    headingCase: choices('headingCase', HEADING_CASES),
    adminSidebar: choices('adminSidebar', ADMIN_SIDEBAR_STYLES),
  };
  readonly adminColorKeys = ['bg', 'text', 'accent'] as const;
  /** the admin sidebar in both modes, for the samples of the admin step */
  adminSamples: { mode: Mode, a: AdminColors }[] = [];
  readonly devices = Object.keys(DEVICES) as (keyof typeof DEVICES)[];
  readonly modes = MODES;
  readonly layouts: { layout: LayoutScheme, boxes: WireBox[] }[] = LAYOUTS.map((layout) => ({ layout, boxes: wireframe(layout.parts) }));
  readonly paletteCards: PaletteCard[] = PALETTES.map((palette) => {
    const theme = withPalette(DEFAULT_THEME, palette);
    return { palette, modes: MODES.map((mode) => ({ mode, colors: schemeColors(theme, mode) })) };
  });
  readonly fontSets = FONT_SETS;
  readonly presetCards = PRESETS.map((preset) => ({ preset, boxes: wireframe(preset.theme) }));
  readonly swatchKeys: (keyof ThemeColors)[] = ['background', 'surface', 'headerBg', 'primary', 'accent', 'text'];
  /** the draft's colours in the mode shown, for the layout thumbnails */
  shownColors: ThemeColors = DEFAULT_THEME.colors;
  readonly detailSteps = STEPS.filter((s) => s.stage === 'layout' && s.id !== 'layout');
  /** what the draft is made of: layout, palette, fonts and ready-made set ids (null = custom) */
  match: { layout: string | null, palette: string | null, fonts: string | null, preset: string | null } =
    { layout: null, palette: null, fonts: null, preset: null };
  readonly schemeDefaults = SCHEME_DEFAULTS;
  /** light/dark mode shown in the preview and edited in the colours step (null = the theme's own) */
  previewMode: Mode | null = null;

  step: Step = STEPS[0];
  device: keyof typeof DEVICES = 'desktop';
  draft: Theme = cloneTheme(DEFAULT_THEME);
  /** published theme JSON ('' = none) */
  publishedJson = '';
  loading = true;
  busy = false;
  warnings: string[] = [];
  cssErrors: string[] = [];
  frameSrc: SafeResourceUrl;
  frameUrl = '/home';
  itemUrl: string | null = null;
  /** sections of the home page in the editor: visible ones in order, then hidden */
  sections: { id: HomeSection, visible: boolean }[] = [];
  history: HistoryEntry[] = [];
  historyError = '';
  importErrors: string[] = [];
  restoredDraft = false;
  publishOpen = false;
  publishNote = '';
  imitateUrl = '';
  imitate: ImitateResponse | null = null;
  colorText: Record<string, string> = {};

  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private lastEdit = { path: '', at: 0 };
  private frameReady = false;
  private postPending = false;
  private subs: Subscription[] = [];
  private loadedFonts = new Set<string>();

  private readonly doc = inject(DOCUMENT);
  // The app root is OnPush: results of requests and messages only show after
  // markForCheck() (clicks in the template mark the view themselves).
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly http = inject(HttpClient);
  private readonly appConfig: AppConfig = inject(APP_CONFIG);
  private readonly store = inject(AppearanceStoreService);
  private readonly appearance = inject(AppearanceService);
  private readonly notifications = inject(NotificationsService);
  private readonly translate = inject(TranslateService);
  private readonly auth = inject(AuthService);

  ngOnInit(): void {
    this.frameSrc = this.sanitizer.bypassSecurityTrustResourceUrl('home');
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    this.doc.defaultView.addEventListener('message', this.onMessage);
    PRESETS.forEach((p) => this.loadFont(p.theme.typography.headings));
    void this.load();
  }

  ngOnDestroy(): void {
    this.subs.forEach((s) => s.unsubscribe());
    this.doc.defaultView?.removeEventListener('message', this.onMessage);
  }

  // ------------------------------------------------------------- loading

  private async load(): Promise<void> {
    try {
      this.publishedJson = (await this.store.published()) ?? '';
    } catch (e) {
      this.reportHttp(e, 'appearance.error.load');
    }
    const base = parseThemeJson(this.publishedJson || this.appearance.seedJson()).theme ?? cloneTheme(DEFAULT_THEME);
    const saved = this.readDraft();
    if (saved && saved !== JSON.stringify(base)) {
      this.draft = validateTheme(JSON.parse(saved)).theme;
      this.restoredDraft = true;
    } else {
      this.draft = base;
    }
    this.afterChange(false);
    this.loading = false;
    this.cdr.markForCheck();
    void this.findItem();
    void this.loadHistory();
  }

  private readDraft(): string | null {
    const raw = this.doc.defaultView.localStorage.getItem(DRAFT_KEY);
    if (!raw) {
      return null;
    }
    try {
      JSON.parse(raw);
      return raw;
    } catch (e) {
      if (e instanceof SyntaxError) {
        this.doc.defaultView.localStorage.removeItem(DRAFT_KEY);
        return null;
      }
      throw e;
    }
  }

  private async findItem(): Promise<void> {
    const api = `${this.appConfig.rest.baseUrl.replace(/\/$/, '')}/api`;
    try {
      const res = await firstValueFrom(this.http.get<{ _embedded?: { searchResult?: { _embedded?: { objects?: { _embedded: { indexableObject: { uuid: string } } }[] } } } }>(
        `${api}/discover/search/objects`, { params: { dsoType: 'ITEM', size: '1' } }));
      const uuid = res._embedded?.searchResult?._embedded?.objects?.[0]?._embedded.indexableObject.uuid;
      this.itemUrl = uuid ? `items/${uuid}` : null;
      this.cdr.markForCheck();
    } catch (e) {
      if (!(e instanceof HttpErrorResponse)) {
        throw e;
      }
      this.itemUrl = null; // no item to preview; the step still works on any item page
    }
  }

  async loadHistory(): Promise<void> {
    try {
      this.history = await this.store.history();
      this.historyError = '';
    } catch (e) {
      if (!(e instanceof HttpErrorResponse || e instanceof Error)) {
        throw e;
      }
      this.historyError = e.message;
    } finally {
      this.cdr.markForCheck();
    }
  }

  // --------------------------------------------------------------- editing

  get(path: string): unknown {
    return path.split('.').reduce((obj: Record<string, unknown>, key) => obj?.[key] as Record<string, unknown>, this.draft as unknown as Record<string, unknown>);
  }

  /** Change one field of the draft (path like "header.variant"). */
  set(path: string, value: unknown): void {
    this.snapshot(path);
    const keys = path.split('.');
    let obj = this.draft as unknown as Record<string, unknown>;
    for (const key of keys.slice(0, -1)) {
      obj = obj[key] as Record<string, unknown>;
    }
    obj[keys[keys.length - 1]] = value;
    this.afterChange();
  }

  setNumber(path: string, value: string | number): void {
    const n = typeof value === 'number' ? value : parseFloat(value);
    if (Number.isFinite(n)) {
      this.set(path, n);
    }
  }

  /** Remember the state for undo, merging quick edits of one field (sliders, typing). */
  private snapshot(path: string): void {
    const now = Date.now();
    if (path !== this.lastEdit.path || now - this.lastEdit.at > 800) {
      this.undoStack.push(JSON.stringify(this.draft));
      if (this.undoStack.length > 100) {
        this.undoStack.shift();
      }
      this.redoStack = [];
    }
    this.lastEdit = { path, at: now };
  }

  replaceDraft(theme: Theme, record = true): void {
    if (record) {
      this.snapshot(`replace-${Date.now()}`);
    }
    this.draft = cloneTheme(theme);
    this.afterChange();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    const prev = this.undoStack.pop();
    if (prev) {
      this.redoStack.push(JSON.stringify(this.draft));
      this.draft = JSON.parse(prev);
      this.lastEdit = { path: '', at: 0 };
      this.afterChange();
    }
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (next) {
      this.undoStack.push(JSON.stringify(this.draft));
      this.draft = JSON.parse(next);
      this.lastEdit = { path: '', at: 0 };
      this.afterChange();
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    if (!(event.ctrlKey || event.metaKey) || target?.closest?.('.cm-editor, textarea, input[type=text], input[type=url]')) {
      return;
    }
    if (event.key === 'z' && !event.shiftKey) {
      event.preventDefault();
      this.undo();
    } else if (event.key === 'y' || (event.key === 'z' && event.shiftKey) || event.key === 'Z') {
      event.preventDefault();
      this.redo();
    }
  }

  get dirty(): boolean {
    return JSON.stringify(this.normalized(this.draft)) !== JSON.stringify(this.normalized(parseThemeJson(this.publishedJson).theme));
  }

  private normalized(theme: Theme | null): Theme | null {
    if (!theme) {
      return null;
    }
    const copy = cloneTheme(theme);
    copy.meta = {};
    return copy;
  }

  private afterChange(save = true): void {
    this.match = {
      layout: matchLayout(this.draft),
      palette: matchPalette(this.draft),
      fonts: matchFonts(this.draft),
      preset: matchQuickPick(this.draft),
    };
    this.shownColors = schemeColors(this.draft, this.shownMode);
    const rendered = renderTheme(this.draft);
    this.warnings = rendered.warnings;
    this.adminSamples = MODES.map((mode) => ({ mode, a: adminColors(this.draft, schemeColors(this.draft, mode), mode) }));
    this.cssErrors = this.draft.customCss ? checkCustomCss(this.draft.customCss, this.draft.customCssExternal).errors : [];
    this.colorText = Object.fromEntries(this.colorKeys.map((k) => [k, this.shownColor(k)]));
    this.sections = [
      ...this.draft.home.order.map((id) => ({ id, visible: true })),
      ...HOME_SECTIONS.filter((id) => !this.draft.home.order.includes(id)).map((id) => ({ id, visible: false })),
    ];
    for (const id of [this.draft.typography.body, this.draft.typography.headings]) {
      this.loadFont(id);
    }
    if (save) {
      this.doc.defaultView.localStorage.setItem(DRAFT_KEY, JSON.stringify(this.draft));
    }
    this.postPreview();
    // edits also come from the CSS editor, outside template events
    this.cdr.markForCheck();
  }

  // ----------------------------------------------------------- preview

  private readonly onMessage = (event: MessageEvent<PreviewMessage>): void => {
    if (event.origin !== this.doc.defaultView.location.origin || event.source !== this.frame?.nativeElement?.contentWindow) {
      return;
    }
    if (event.data?.type === 'ap-frame-ready') {
      this.frameReady = true;
      this.postPreview(true);
    } else if (event.data?.type === 'ap-frame-url' && typeof event.data.url === 'string') {
      this.frameUrl = event.data.url;
      this.cdr.markForCheck();
    }
  };

  /** Send the draft to the frame, at most once per animation frame. */
  private postPreview(now = false): void {
    if (!this.frameReady || !this.frame) {
      return;
    }
    const send = () => {
      this.postPending = false;
      const message: PreviewMessage = { type: 'ap-preview', theme: this.draft, mode: this.shownMode, admin: this.step.id === 'admin' };
      this.frame.nativeElement.contentWindow?.postMessage(message, this.doc.defaultView.location.origin);
    };
    if (now) {
      send();
    } else if (!this.postPending) {
      this.postPending = true;
      this.doc.defaultView.requestAnimationFrame(send);
    }
  }

  navigate(target: 'home' | 'search' | 'item' | 'browse'): void {
    const url = target === 'item' ? this.itemUrl : target === 'browse' ? 'browse/title' : target;
    if (url) {
      this.frameReady = false;
      this.frameSrc = this.sanitizer.bypassSecurityTrustResourceUrl(url);
    }
  }

  get deviceWidth(): string {
    return DEVICES[this.device];
  }

  openStep(step: Step): void {
    const adminBefore = this.step.id === 'admin';
    this.step = step;
    // the frame shows the admin sidebar only in the admin step
    if (adminBefore !== (step.id === 'admin')) {
      this.postPreview(true);
    }
    // the samples of the step's cards are set in their own fonts
    if (step.id === 'fonts') {
      FONT_SETS.forEach((f) => this.loadFont(f.typography.headings));
    }
    const url = this.frameUrl;
    if (step.preview === 'search' && !/^\/(search|browse)/.test(url)) {
      this.navigate('search');
    } else if (step.preview === 'item' && !/^\/(items|entities)\//.test(url)) {
      this.navigate('item');
    } else if (step.preview === 'home' && !/^\/(home)?(\?|$)/.test(url) && step.id !== 'colors' && step.id !== 'fonts') {
      this.navigate('home');
    }
    if (step.id === 'history') {
      void this.loadHistory();
    }
  }

  nextStep(delta: number): void {
    const i = this.steps.indexOf(this.step) + delta;
    if (i >= 0 && i < this.steps.length) {
      this.openStep(this.steps[i]);
    }
  }

  // ------------------------------------------------------------ presets

  applyPreset(preset: Preset): void {
    const theme = cloneTheme(preset.theme);
    // Keep the administrator's custom CSS when switching styles.
    theme.customCss = this.draft.customCss;
    theme.customCssExternal = this.draft.customCssExternal;
    // and the admin sidebar's colours (they are not part of the sets)
    theme.admin = cloneTheme(this.draft.admin);
    this.replaceDraft(theme);
  }

  // ------------------------------------------------- layouts and palettes

  /** Stage 1: another page layout, colours and fonts kept. */
  applyLayout(layout: LayoutScheme): void {
    this.replaceDraft(this.withPresetId(withLayout(this.draft, layout)));
  }

  /**
   * Stage 2: another palette. Its suggested fonts come with it unless the
   * fonts were chosen by hand (they are not the previous palette's suggestion).
   */
  applyPalette(palette: Palette): void {
    const before = this.match.palette ? paletteById(this.match.palette) : null;
    let theme = withPalette(this.draft, palette);
    const suggested = fontSetById(palette.fonts);
    if (suggested && (!this.match.fonts || this.match.fonts === before?.fonts)) {
      theme = withFonts(theme, suggested);
    }
    this.previewMode = null;
    this.replaceDraft(this.withPresetId(theme));
  }

  applyFonts(fonts: FontSet): void {
    this.replaceDraft(this.withPresetId(withFonts(this.draft, fonts)));
  }

  /** The ready-made set id when the draft is exactly one, else empty ("custom"). */
  private withPresetId(theme: Theme): Theme {
    theme.preset = QUICK_PICKS.find((q) => q.layout === matchLayout(theme) && q.palette === matchPalette(theme)
      && q.fonts === matchFonts(theme))?.id ?? '';
    return theme;
  }

  /** Colour of a thumbnail box. */
  wireFill(box: WireBox, c: ThemeColors): string {
    switch (box.kind) {
      case 'bar': return c.headerBg === c.background ? c.navBg : c.headerBg;
      case 'logo': return c.headerBg === c.background && c.navBg !== c.background ? c.navText : c.headerText;
      case 'image': return c.primary;
      case 'accent': return c.primary;
      case 'box': return c.surface;
      case 'line': return c.muted;
      case 'panel': return c.surface;
      case 'foot': return c.footerBg;
    }
  }

  get suggestedFonts(): string | null {
    return this.match.palette ? paletteById(this.match.palette)?.fonts ?? null : null;
  }

  fontSetLabel(set: FontSet): string {
    const name = (id: string) => this.fonts.find((f) => f.id === id)?.label ?? id;
    return set.typography.body === set.typography.headings ? name(set.typography.body)
      : `${name(set.typography.headings)} + ${name(set.typography.body)}`;
  }

  /** Name of the layout, palette or font set the draft uses, or "custom". */
  partName(kind: 'layout' | 'palette' | 'fonts'): string {
    const id = this.match[kind];
    if (!id) {
      return this.translate.instant(`appearance.custom.${kind}`);
    }
    if (kind === 'fonts') {
      return this.fontSetLabel(fontSetById(id));
    }
    return this.translate.instant(`appearance.${kind}.${id}.name`);
  }

  /** "Layout · palette" of a ready-made set. */
  presetParts(preset: Preset): string {
    const pick = QUICK_PICKS.find((q) => q.id === preset.id);
    return pick ? this.translate.instant('appearance.preset.parts', {
      layout: this.translate.instant(`appearance.layout.${pick.layout}.name`),
      palette: this.translate.instant(`appearance.palette.${pick.palette}.name`),
    }) : '';
  }

  presetName(preset: Preset): string {
    const key = `appearance.preset.${preset.id}.name`;
    const t = this.translate.instant(key);
    return t === key ? preset.theme.name : t;
  }

  // ------------------------------------------------------------- colours

  get shownMode(): Mode {
    return this.previewMode ?? this.draft.mode;
  }

  /** Whether the colours step edits the opposite mode (scheme.alternate) instead of `colors`. */
  get editingAlternate(): boolean {
    return this.shownMode !== this.draft.mode;
  }

  get alternateCount(): number {
    return Object.keys(this.draft.scheme.alternate).length;
  }

  /** Show (and edit) the site in light or dark mode. */
  previewIn(mode: Mode): void {
    this.previewMode = mode === this.draft.mode ? null : mode;
    this.afterChange(false);
  }

  private shownColor(key: keyof ThemeColors): string {
    return schemeColors(this.draft, this.shownMode)[key];
  }

  private colorPath(key: keyof ThemeColors): string {
    return this.editingAlternate ? `scheme.alternate.${key}` : `colors.${key}`;
  }

  isOverridden(key: keyof ThemeColors): boolean {
    return this.editingAlternate && key in this.draft.scheme.alternate;
  }

  resetColor(key: keyof ThemeColors): void {
    this.snapshot(`reset-${key}-${Date.now()}`);
    delete this.draft.scheme.alternate[key];
    this.afterChange();
  }

  resetAlternate(): void {
    this.snapshot(`reset-alternate-${Date.now()}`);
    this.draft.scheme.alternate = {};
    this.afterChange();
  }

  hex(key: keyof ThemeColors): string {
    const c = parseColor(this.shownColor(key));
    return c ? toHex({ ...c, a: 1 }) : '#000000';
  }

  alpha(key: keyof ThemeColors): number {
    return Math.round((parseColor(this.shownColor(key))?.a ?? 1) * 100);
  }

  setColor(key: keyof ThemeColors, value: string): void {
    // Keep the opacity of translucent colours when picking a new hue.
    const a = parseColor(this.shownColor(key))?.a ?? 1;
    this.set(this.colorPath(key), a < 1 ? withAlpha(value, a) : value);
  }

  setAlpha(key: keyof ThemeColors, percent: string | number): void {
    this.set(this.colorPath(key), withAlpha(this.hex(key), Number(percent) / 100));
  }

  typeColor(key: keyof ThemeColors, value: string): void {
    this.colorText[key] = value;
    const v = value.trim();
    if (isThemeColor(v)) {
      this.set(this.colorPath(key), v);
    }
  }

  isColorValid(key: string): boolean {
    return isThemeColor((this.colorText[key] ?? '').trim());
  }

  derive(): void {
    this.snapshot(`derive-${Date.now()}`);
    this.draft.colors = derivePalette(this.draft.colors.primary, this.draft.mode);
    this.draft.scheme.alternate = {};
    this.previewMode = null;
    this.afterChange();
  }

  setMode(mode: 'light' | 'dark'): void {
    if (mode === this.draft.mode) {
      return;
    }
    this.snapshot(`mode-${Date.now()}`);
    this.draft.mode = mode;
    this.draft.colors = derivePalette(this.draft.colors.primary, mode);
    this.draft.scheme.alternate = {};
    this.previewMode = null;
    this.afterChange();
  }

  // ---------------------------------------------------------------- fonts

  fontsIn(category: string): typeof FONTS {
    return this.fonts.filter((f) => (category === 'sans' ? ['sans', 'system'].includes(f.category) : f.category === category));
  }

  fontFamily(id: string): string {
    return fontStack(id);
  }

  private loadFont(id: string): void {
    const href = fontStylesheet(id);
    if (!href || this.loadedFonts.has(href)) {
      return;
    }
    this.loadedFonts.add(href);
    const link = this.doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    this.doc.head.appendChild(link);
  }

  // ------------------------------------------------------------ home page

  moveSection(index: number, delta: number): void {
    const list = [...this.sections];
    const target = index + delta;
    if (target < 0 || target >= list.length) {
      return;
    }
    [list[index], list[target]] = [list[target], list[index]];
    this.setSections(list);
  }

  toggleSection(index: number): void {
    this.setSections(this.sections.map((s, i) => (i === index ? { ...s, visible: !s.visible } : s)));
  }

  /** Order and hidden sections together: a hidden late section (e.g. news) must stay hidden when read back. */
  private setSections(list: { id: HomeSection, visible: boolean }[]): void {
    const order = list.filter((s) => s.visible).map((s) => s.id);
    this.set('home', { ...this.draft.home, order, hidden: hiddenSections(order) });
    // keep hidden sections where the user put them in the editor list
    this.sections = list;
  }

  // ------------------------------------------------------------- imitate

  async runImitate(): Promise<void> {
    if (!this.imitateUrl.trim()) {
      return;
    }
    this.busy = true;
    this.imitate = null;
    try {
      this.imitate = await firstValueFrom(this.http.post<ImitateResponse>(
        new URL('appearance-api/imitate', this.doc.baseURI).href, { url: this.imitateUrl.trim() },
        { headers: { 'X-Requested-With': 'dspace-appearance' }, withCredentials: true }));
    } catch (e) {
      if (!(e instanceof HttpErrorResponse)) {
        throw e;
      }
      this.imitate = { ok: false, error: e.error?.error ?? `${e.status} ${e.statusText}` };
    } finally {
      this.busy = false;
      this.cdr.markForCheck();
    }
  }

  applyImitation(part: 'all' | 'colors' | 'fonts'): void {
    const proposal = this.imitate?.proposal;
    if (!proposal) {
      return;
    }
    const subset = part === 'all' ? proposal
      : part === 'colors' ? { mode: proposal.mode, colors: proposal.colors }
        : { typography: proposal.typography };
    const { theme } = validateTheme(subset, this.draft);
    if (part === 'all' && typeof proposal.name === 'string') {
      theme.name = proposal.name;
    }
    theme.preset = part === 'all' ? 'imitated' : theme.preset;
    this.replaceDraft(theme);
  }

  // ---------------------------------------------------- publish & history

  async publish(): Promise<void> {
    this.busy = true;
    const theme = validateTheme(this.draft).theme;
    const user = await firstValueFrom(this.auth.getAuthenticatedUserFromStore());
    theme.meta = {
      savedAt: new Date().toISOString(),
      savedBy: user?.email ?? undefined,
      note: this.publishNote.trim() || undefined,
    };
    const json = JSON.stringify(theme);
    try {
      const historyProblem = await this.store.publish(json);
      this.publishedJson = json;
      this.appearance.setPublished(json);
      this.doc.defaultView.localStorage.removeItem(DRAFT_KEY);
      this.restoredDraft = false;
      this.publishOpen = false;
      this.publishNote = '';
      this.notifications.success(this.translate.get('appearance.publish.success'));
      if (historyProblem) {
        this.notifications.warning(this.translate.get('appearance.publish.history-failed', { error: historyProblem }));
      }
      void this.loadHistory();
    } catch (e) {
      this.reportHttp(e, 'appearance.publish.error');
    } finally {
      this.busy = false;
      this.cdr.markForCheck();
    }
  }

  discard(): void {
    const published = parseThemeJson(this.publishedJson).theme ?? cloneTheme(DEFAULT_THEME);
    this.replaceDraft(published);
    this.doc.defaultView.localStorage.removeItem(DRAFT_KEY);
    this.restoredDraft = false;
  }

  async removeTheme(): Promise<void> {
    if (!this.doc.defaultView.confirm(this.translate.instant('appearance.history.remove.confirm'))) {
      return;
    }
    this.busy = true;
    try {
      await this.store.publish(null);
      this.publishedJson = '';
      this.appearance.setPublished(null);
      this.notifications.success(this.translate.get('appearance.history.remove.success'));
      void this.loadHistory();
    } catch (e) {
      this.reportHttp(e, 'appearance.publish.error');
    } finally {
      this.busy = false;
      this.cdr.markForCheck();
    }
  }

  /** "2026-12-05 14:30" in the browser's time zone. */
  when(iso: string | undefined): string {
    const d = iso ? new Date(iso) : null;
    if (!d || isNaN(d.getTime())) {
      return '';
    }
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  restore(entry: HistoryEntry): void {
    const { theme, errors } = parseThemeJson(entry.json);
    if (theme) {
      this.replaceDraft(theme);
    }
    this.importErrors = errors;
  }

  exportTheme(): void {
    const blob = new Blob([JSON.stringify(this.draft, null, 2) + '\n'], { type: 'application/json' });
    const a = this.doc.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `theme-${(this.draft.name || 'dspace').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  importTheme(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    void file.text().then((text) => {
      const { theme, errors } = parseThemeJson(text);
      this.importErrors = errors;
      if (theme) {
        this.replaceDraft(theme);
      }
      this.cdr.markForCheck();
    });
  }

  private reportHttp(e: unknown, key: string): void {
    if (e instanceof HttpErrorResponse) {
      this.notifications.error(this.translate.get(key, { error: `${e.status} ${e.statusText}` }));
      return;
    }
    throw e;
  }

  // --------------------------------------------------------- admin sidebar

  /** A custom colour of the admin sidebar as #rrggbb for the colour picker. */
  adminHex(key: 'bg' | 'text' | 'accent'): string {
    const c = parseColor(this.draft.admin[key]);
    return c ? toHex({ ...c, a: 1 }) : '#000000';
  }

  setAdminColor(key: 'bg' | 'text' | 'accent', value: string): void {
    if (isThemeColor(value)) {
      this.set(`admin.${key}`, value);
    }
  }

  /** Start custom colours from what the current style shows in the mode previewed. */
  customizeAdmin(): void {
    const a = adminColors(this.draft, schemeColors(this.draft, this.shownMode), this.shownMode);
    this.snapshot(`admin-custom-${Date.now()}`);
    this.draft.admin = { sidebar: 'custom', bg: a.bg, text: a.text, accent: a.marker };
    this.afterChange();
  }

  get adminWarnings(): string[] {
    return this.warnings.filter((w) => w.includes('admin sidebar'));
  }
}
