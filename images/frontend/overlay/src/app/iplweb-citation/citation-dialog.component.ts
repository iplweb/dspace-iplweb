// dspace-iplweb citation export dialog (docs/citation.md): a format menu,
// a live preview, copy and download. Loaded with the first click on "Cite"
// (citation-button.component.ts); citation-js and the CSL style of the chosen
// format are loaded when the dialog opens (browser only, from this site:
// assets/iplweb-citation/, no requests to other sites).
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  Input,
  OnInit,
  signal,
} from '@angular/core';
import { NotificationsService } from '@dspace/core/notification-system/notifications.service';
import { Item } from '@dspace/core/shared/item.model';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';

import {
  AssetReader,
  CitationJs,
  RenderedCitation,
  renderCitation,
} from './citation-render';
import {
  CitationSettings,
  CitationStyle,
  citationFilename,
  ClipboardEnv,
  copyCitation,
  CslItem,
  cslLocale,
  initialStyle,
  itemToCsl,
  MissingField,
  missingFields,
  STORAGE_KEY,
} from './citation.model';

/** citation-js with the plugins the formats need (a lazy chunk of its own). */
async function loadCitationJs(): Promise<CitationJs> {
  const [core] = await Promise.all([
    import('@citation-js/core'),
    import('@citation-js/plugin-csl'),
    import('@citation-js/plugin-bibtex'),
    import('@citation-js/plugin-ris'),
  ]);
  return core as unknown as CitationJs;
}

let citationJs: Promise<CitationJs> | null = null;

@Component({
  selector: 'ds-iplweb-citation-dialog',
  templateUrl: './citation-dialog.component.html',
  styleUrls: ['./citation-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslateModule,
  ],
})
export class CitationDialogComponent implements OnInit {
  @Input() item: Item;
  @Input() settings: CitationSettings;

  readonly style = signal<CitationStyle | null>(null);
  readonly result = signal<RenderedCitation | null>(null);
  readonly loading = signal(true);
  /** formatting failed (translation key) */
  readonly error = signal('');
  readonly missing = signal<MissingField[]>([]);
  /** copying refused by the browser: the text is shown selected, to copy by hand */
  readonly manual = signal(false);
  /** text of the dialog's own live region */
  readonly status = signal('');

  readonly modal = inject(NgbActiveModal);
  private readonly document = inject(DOCUMENT);
  private readonly notifications = inject(NotificationsService);
  private readonly translate = inject(TranslateService);

  private csl: CslItem;
  /** the newest request wins when the visitor switches formats quickly */
  private generation = 0;

  get bibliographyStyles(): CitationStyle[] {
    return this.settings.styles.filter((s) => s.kind === 'csl');
  }

  get fileFormats(): CitationStyle[] {
    return this.settings.styles.filter((s) => s.kind !== 'csl');
  }

  /** A proper name as it is, a translation key translated. */
  label(style: CitationStyle): string {
    return style.label.startsWith('iplweb.') ? this.translate.instant(style.label) : style.label;
  }

  ngOnInit(): void {
    const url = this.document.defaultView?.location?.href?.split(/[?#]/)[0];
    this.csl = itemToCsl(this.item.metadata, this.item.uuid ?? this.item.id, url);
    this.missing.set(missingFields(this.csl));
    void this.select(initialStyle(this.settings, this.readSaved()).key, false);
  }

  onSelect(event: Event): void {
    void this.select((event.target as HTMLSelectElement).value, true);
  }

  async select(key: string, remember: boolean): Promise<void> {
    const style = this.settings.styles.find((s) => s.key === key);
    if (!style) {
      return;
    }
    this.style.set(style);
    if (remember) {
      this.save(key);
    }
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    this.manual.set(false);
    this.status.set('');
    let rendered: RenderedCitation;
    try {
      citationJs ??= loadCitationJs();
      const cjs = await citationJs;
      rendered = await renderCitation(cjs, this.csl, style, cslLocale(this.translate.currentLang), this.reader);
    } catch (error) {
      // a chunk or a style file that cannot be loaded, or a citation-js error:
      // logged, and the dialog says the format is not available
      console.error(`Cannot format the citation (${style.key})`, error);
      citationJs = null;
      if (generation === this.generation) {
        this.result.set(null);
        this.error.set('iplweb.citation.error.format');
        this.loading.set(false);
      }
      return;
    }
    if (generation === this.generation) {
      this.result.set(rendered);
      this.loading.set(false);
    }
  }

  async copy(): Promise<void> {
    const result = this.result();
    if (!result) {
      return;
    }
    const view = this.document.defaultView as (Window & { ClipboardItem?: ClipboardEnv['ClipboardItem'] }) | null;
    const env: ClipboardEnv = { clipboard: view?.navigator?.clipboard, ClipboardItem: view?.ClipboardItem };
    if (await copyCitation(env, result.text, result.html)) {
      this.manual.set(false);
      this.status.set(this.translate.instant('iplweb.citation.copied'));
      this.notifications.success(this.translate.instant('iplweb.citation.copied'), undefined, { timeOut: 3000 });
      return;
    }
    this.manual.set(true);
    this.status.set(this.translate.instant('iplweb.citation.copy-manually'));
    setTimeout(() => {
      const field = this.document.getElementById('iplweb-citation-manual') as HTMLTextAreaElement | null;
      field?.focus();
      field?.select();
    });
  }

  download(): void {
    const result = this.result();
    const style = this.style();
    const view = this.document.defaultView;
    if (!result || !style || !view) {
      return;
    }
    const url = view.URL.createObjectURL(new Blob([result.text], { type: style.mime }));
    const link = this.document.createElement('a');
    link.href = url;
    link.download = citationFilename(this.csl.title, style);
    this.document.body.appendChild(link);
    link.click();
    link.remove();
    // after the browser has taken the file
    setTimeout(() => view.URL.revokeObjectURL(url), 1000);
    this.status.set(this.translate.instant('iplweb.citation.downloaded'));
  }

  /** Bundled styles and locales, from this site (the document's base, as every DSpace asset). */
  private readonly reader: AssetReader = async (path: string) => {
    const url = new URL(`assets/iplweb-citation/${path}`, this.document.baseURI).toString();
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`${url}: HTTP ${response.status}`);
    }
    return response.text();
  };

  private storage(): Storage | null {
    try {
      return this.document.defaultView?.localStorage ?? null;
    } catch (error) {
      if (error instanceof DOMException) {
        return null; // storage blocked by the browser's privacy settings
      }
      throw error;
    }
  }

  private readSaved(): string | null {
    return this.storage()?.getItem(STORAGE_KEY) ?? null;
  }

  private save(key: string): void {
    try {
      this.storage()?.setItem(STORAGE_KEY, key);
    } catch (error) {
      if (!(error instanceof DOMException)) {
        throw error;
      }
      // quota exceeded or storage blocked: the choice is not remembered
    }
  }
}
