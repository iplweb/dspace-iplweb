// dspace-iplweb: a small WYSIWYG editor for HTML texts, used by "Site texts"
// (Edit CMS metadata) and "End user agreement" (Edit User Agreement), built
// on TipTap (ProseMirror). It has no Angular peer
// dependency, so it does not tie the UI to an Angular version.
//
// TipTap needs the DOM: it is imported dynamically in the browser only, so
// server-side rendering never loads it (the server renders the HTML source
// textarea, which the browser replaces with the editor).
//
// The value is HTML. A text with markup the editor cannot represent (CSS
// classes, <div>, tables, Markdown, ...) would lose it in the visual editor,
// so such a text opens in HTML source mode instead.
import { isPlatformBrowser } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  Inject,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  PLATFORM_ID,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  TranslateModule,
  TranslateService,
} from '@ngx-translate/core';
import type { Editor } from '@tiptap/core';

/**
 * Unwraps the <p> the editor puts around the text of every list item and
 * quote (extra spacing on the pages, and not what people write by hand).
 */
function unwrapParagraphs(div: HTMLElement): void {
  div.querySelectorAll('li > p:only-child, blockquote > p:only-child').forEach((p) => {
    const otherText = Array.from(p.parentElement.childNodes)
      .some((n) => n !== p && n.nodeType === Node.TEXT_NODE && n.textContent.trim() !== '');
    if (!otherText) {
      p.replaceWith(...Array.from(p.childNodes));
    }
  });
}

/** The editor's HTML as stored: paragraphs in lists unwrapped, no empty paragraphs at the ends. */
function cleanHtml(html: string): string {
  const div = document.createElement('div');
  div.innerHTML = html;
  unwrapParagraphs(div);
  return div.innerHTML.replace(/^(<p><\/p>)+|(<p><\/p>)+$/g, '');
}

/** Serialised HTML in a comparable form: what the editor changes without changing the content is ignored. */
function normaliseHtml(html: string): string {
  const div = document.createElement('div');
  div.innerHTML = html || '';
  unwrapParagraphs(div);
  // Attribute order does not matter.
  div.querySelectorAll('*').forEach((el) => {
    const attrs = Array.from(el.attributes).map((a) => [a.name, a.value])
      .sort(([a], [b]) => a.localeCompare(b));
    attrs.forEach(([name]) => el.removeAttribute(name));
    attrs.forEach(([name, value]) => el.setAttribute(name, value));
  });
  return div.innerHTML
    .replace(/>\s+</g, '><')
    .replace(/\s+/g, ' ')
    .replace(/<p><\/p>/g, '')
    .trim();
}

/** Plain text without markup or Markdown syntax: the editor only wraps it in a paragraph. */
function isPlainText(text: string): boolean {
  return !/[<>]/.test(text) && !/(^|\n)\s*([#>*+-]|\d+\.)\s|[*_`]|\]\(/.test(text);
}

interface ToolbarButton {
  /** translation key of the tooltip */
  title: string;
  icon: string;
  run: (editor: Editor) => void;
  active?: (editor: Editor) => boolean;
}

@Component({
  selector: 'ds-iplweb-html-editor',
  templateUrl: './html-editor.component.html',
  styleUrls: ['./html-editor.component.scss'],
  imports: [
    FormsModule,
    TranslateModule,
  ],
})
export class HtmlEditorComponent implements AfterViewInit, OnChanges, OnDestroy {

  @Input() value = '';
  @Output() valueChange = new EventEmitter<string>();
  /** accessible label of the editing area */
  @Input() label = '';

  @ViewChild('editorHost') editorHost: ElementRef<HTMLElement>;

  /** HTML source mode (always on the server and until the editor is loaded) */
  source = true;
  /** the visual editor could not be loaded or the text does not fit it */
  notice: string | null = null;
  editor: Editor | null = null;
  /** the HTML last emitted, to tell our own changes coming back from the parent from new ones */
  private emitted: string | null = null;

  readonly buttons: ToolbarButton[][] = [
    [
      { title: 'iplweb.editor.bold', icon: 'fas fa-bold', run: (e) => e.chain().focus().toggleBold().run(), active: (e) => e.isActive('bold') },
      { title: 'iplweb.editor.italic', icon: 'fas fa-italic', run: (e) => e.chain().focus().toggleItalic().run(), active: (e) => e.isActive('italic') },
      { title: 'iplweb.editor.underline', icon: 'fas fa-underline', run: (e) => e.chain().focus().toggleUnderline().run(), active: (e) => e.isActive('underline') },
      { title: 'iplweb.editor.strike', icon: 'fas fa-strikethrough', run: (e) => e.chain().focus().toggleStrike().run(), active: (e) => e.isActive('strike') },
    ],
    [
      { title: 'iplweb.editor.bullet-list', icon: 'fas fa-list-ul', run: (e) => e.chain().focus().toggleBulletList().run(), active: (e) => e.isActive('bulletList') },
      { title: 'iplweb.editor.ordered-list', icon: 'fas fa-list-ol', run: (e) => e.chain().focus().toggleOrderedList().run(), active: (e) => e.isActive('orderedList') },
      { title: 'iplweb.editor.blockquote', icon: 'fas fa-quote-right', run: (e) => e.chain().focus().toggleBlockquote().run(), active: (e) => e.isActive('blockquote') },
      { title: 'iplweb.editor.rule', icon: 'fas fa-minus', run: (e) => e.chain().focus().setHorizontalRule().run() },
    ],
    [
      { title: 'iplweb.editor.link', icon: 'fas fa-link', run: (e) => this.editLink(e), active: (e) => e.isActive('link') },
      { title: 'iplweb.editor.unlink', icon: 'fas fa-unlink', run: (e) => e.chain().focus().extendMarkRange('link').unsetLink().run() },
      { title: 'iplweb.editor.image', icon: 'fas fa-image', run: (e) => this.insertImage(e) },
    ],
    [
      { title: 'iplweb.editor.clear', icon: 'fas fa-remove-format', run: (e) => e.chain().focus().unsetAllMarks().clearNodes().run() },
      { title: 'iplweb.editor.undo', icon: 'fas fa-undo', run: (e) => e.chain().focus().undo().run() },
      { title: 'iplweb.editor.redo', icon: 'fas fa-redo', run: (e) => e.chain().focus().redo().run() },
    ],
  ];

  readonly blockTypes = [
    { value: 'p', label: 'iplweb.editor.paragraph' },
    { value: 'h2', label: 'iplweb.editor.heading-2' },
    { value: 'h3', label: 'iplweb.editor.heading-3' },
    { value: 'h4', label: 'iplweb.editor.heading-4' },
  ];

  constructor(
    @Inject(PLATFORM_ID) private platformId: object,
    private translate: TranslateService,
    private cdr: ChangeDetectorRef,
  ) {
  }

  async ngAfterViewInit(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    try {
      const [{ Editor: EditorClass }, { default: StarterKit }, { default: Image }] = await Promise.all([
        import('@tiptap/core'),
        import('@tiptap/starter-kit'),
        import('@tiptap/extension-image'),
      ]);
      this.editor = new EditorClass({
        element: this.editorHost.nativeElement,
        extensions: [
          StarterKit.configure({
            link: {
              openOnClick: false,
              autolink: true,
              // keep links as typed: no target/rel added to every link
              HTMLAttributes: { target: null, rel: null, class: null },
            },
          }),
          Image,
        ],
        content: this.value || '',
        editorProps: {
          attributes: {
            'class': 'iplweb-html-editor-content form-control',
            'aria-label': this.label,
            'role': 'textbox',
            'aria-multiline': 'true',
          },
        },
        onUpdate: ({ editor }) => this.emit(editor.isEmpty ? '' : cleanHtml(editor.getHTML())),
        onTransaction: () => this.cdr.markForCheck(),
      });
    } catch (e) {
      // Chunk failed to load (e.g. network): the HTML source mode still works.
      console.error('Cannot load the visual editor', e);
      this.notice = 'iplweb.editor.load-error';
      this.cdr.detectChanges();
      return;
    }
    this.chooseMode();
    this.cdr.detectChanges();
  }

  /**
   * A value set by the parent after the editor was created (e.g. loaded after
   * the page was shown) replaces the content; the mode is chosen again.
   */
  ngOnChanges(changes: SimpleChanges): void {
    const change = changes.value;
    if (!this.editor || !change || (change.currentValue ?? '') === (this.emitted ?? '')) {
      return;
    }
    this.editor.commands.setContent(this.value || '', { emitUpdate: false });
    this.chooseMode();
  }

  /** Visual mode if the editor keeps the text as it is, else the HTML source with a notice. */
  private chooseMode() {
    if (this.fitsEditor(this.value)) {
      this.source = false;
      this.notice = null;
    } else {
      this.source = true;
      this.notice = 'iplweb.editor.source-only';
    }
  }

  ngOnDestroy(): void {
    this.editor?.destroy();
  }

  /** Whether the visual editor keeps the HTML as it is. */
  private fitsEditor(html: string): boolean {
    if (!this.editor || !html?.trim() || isPlainText(html)) {
      return true;
    }
    return normaliseHtml(this.editor.getHTML()) === normaliseHtml(html);
  }

  private emit(html: string) {
    this.value = html;
    this.emitted = html;
    this.valueChange.emit(html);
  }

  onSourceChange(html: string) {
    this.emit(html);
  }

  toggleSource() {
    if (!this.editor) {
      return;
    }
    if (this.source) {
      this.editor.commands.setContent(this.value || '', { emitUpdate: false });
      if (!this.fitsEditor(this.value)
          && !window.confirm(this.translate.instant('iplweb.editor.confirm-lossy'))) {
        return;
      }
      this.notice = null;
      this.source = false;
      // The editor's output is what will be saved from now on.
      this.emit(this.editor.isEmpty ? '' : cleanHtml(this.editor.getHTML()));
    } else {
      this.source = true;
    }
  }

  blockType(): string {
    const e = this.editor;
    for (const level of [2, 3, 4]) {
      if (e?.isActive('heading', { level })) {
        return 'h' + level;
      }
    }
    return 'p';
  }

  setBlockType(value: string) {
    const chain = this.editor.chain().focus();
    if (value === 'p') {
      chain.setParagraph().run();
    } else {
      chain.setHeading({ level: Number(value.substring(1)) as 2 | 3 | 4 }).run();
    }
  }

  private editLink(e: Editor) {
    const previous = e.getAttributes('link').href ?? '';
    const url = window.prompt(this.translate.instant('iplweb.editor.link-prompt'), previous);
    if (url === null) {
      return;
    }
    if (url.trim() === '') {
      e.chain().focus().extendMarkRange('link').unsetLink().run();
    } else {
      e.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run();
    }
  }

  private insertImage(e: Editor) {
    const url = window.prompt(this.translate.instant('iplweb.editor.image-prompt'), 'https://');
    if (url && url.trim() && url.trim() !== 'https://') {
      const alt = window.prompt(this.translate.instant('iplweb.editor.image-alt-prompt'), '') ?? '';
      e.chain().focus().setImage({ src: url.trim(), alt }).run();
    }
  }
}
