// dspace-iplweb appearance: CSS editor of the designer. CodeMirror 6 is
// bundled separately (assets/appearance/vendor/codemirror.js, built by
// images/frontend/appearance/build.js) and loaded only when this component is
// shown; until then, or if it cannot be loaded, a plain text area is used.
import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  inject,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  signal,
  ViewChild,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { FormsModule } from '@angular/forms';

interface CssEditorHandle {
  setValue(value: string): void;
  destroy(): void;
}

interface CssEditorFactory {
  create(parent: HTMLElement, text: string, onChange: (text: string) => void): CssEditorHandle;
}

type EditorWindow = Window & { dspaceCssEditor?: CssEditorFactory };

let loading: Promise<CssEditorFactory | null> | null = null;

function loadEditor(doc: Document): Promise<CssEditorFactory | null> {
  const win = doc.defaultView as EditorWindow;
  if (win.dspaceCssEditor) {
    return Promise.resolve(win.dspaceCssEditor);
  }
  loading ??= new Promise((resolve) => {
    const script = doc.createElement('script');
    script.src = new URL('assets/appearance/vendor/codemirror.js', doc.baseURI).href;
    script.onload = () => resolve(win.dspaceCssEditor ?? null);
    script.onerror = () => {
      console.warn('appearance: the CSS editor could not be loaded, using a plain text box');
      loading = null;
      resolve(null);
    };
    doc.head.appendChild(script);
  });
  return loading;
}

@Component({
  selector: 'ds-appearance-css-editor',
  template: `
    <div #host class="ap-css-editor" [class.d-none]="!ready()"></div>
    @if (!ready()) {
      <textarea class="form-control font-monospace ap-css-fallback" rows="16" spellcheck="false"
        [ngModel]="value" (ngModelChange)="valueChange.emit($event)" [attr.aria-label]="label"></textarea>
    }
  `,
  styles: [`
    .ap-css-editor { border: 1px solid #ced4da; border-radius: .375rem; overflow: hidden; background: #fff; color: #1d2228; }
    .ap-css-editor ::ng-deep .cm-editor { height: 22rem; font-size: 13px; }
    .ap-css-editor ::ng-deep .cm-editor.cm-focused { outline: 2px solid #86b7fe; }
    .ap-css-fallback { font-size: 13px; min-height: 22rem; }
  `],
  imports: [FormsModule],
})
export class CssEditorComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() value = '';
  @Input() label = 'CSS';
  @Output() valueChange = new EventEmitter<string>();
  @ViewChild('host', { static: true }) host: ElementRef<HTMLElement>;

  // A signal: the editor is created in a promise callback, outside the
  // events Angular's change detection follows.
  readonly ready = signal(false);
  private readonly doc = inject(DOCUMENT);
  private editor: CssEditorHandle | null = null;
  private destroyed = false;

  ngAfterViewInit(): void {
    void loadEditor(this.doc).then((factory) => {
      if (!factory || this.destroyed) {
        return;
      }
      this.editor = factory.create(this.host.nativeElement, this.value ?? '', (text) => {
        this.value = text;
        this.valueChange.emit(text);
      });
      this.ready.set(true);
    });
  }

  ngOnChanges(): void {
    this.editor?.setValue(this.value ?? '');
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.editor?.destroy();
  }
}
