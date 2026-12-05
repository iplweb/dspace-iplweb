// dspace-iplweb quick search: the dialog ("/" or the header magnifier). One
// input; while typing, results grouped by kind (items, authors, communities
// and collections, subjects). Combobox pattern: the focus stays in the input,
// the active result is aria-activedescendant. Opened with NgbModal (focus
// trap, Esc, focus returned on close), full screen on small screens.
import {
  AfterViewChecked,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  ViewChild,
  ViewEncapsulation,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  Router,
  RouterLink,
} from '@angular/router';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule } from '@ngx-translate/core';
import {
  concat,
  debounceTime,
  distinctUntilChanged,
  map,
  of,
  Subject,
  switchMap,
} from 'rxjs';

import {
  DEBOUNCE_MS,
  isSearchable,
  moveActive,
  QuickSearchGroup,
  QuickSearchResult,
} from './quick-search.model';
import { QuickSearchService } from './quick-search.service';

type State = 'idle' | 'loading' | 'done';

/** What Enter or a click opens. */
type Choice =
  | { kind: 'result', result: QuickSearchResult }
  | { kind: 'recent', query: string }
  | { kind: 'all' };

@Component({
  selector: 'ds-iplweb-quick-search-dialog',
  templateUrl: './quick-search-dialog.component.html',
  styleUrls: ['./quick-search-dialog.component.scss'],
  // the dialog frame (.modal-dialog, .modal-content) is outside this component
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslateModule],
})
export class QuickSearchDialogComponent implements AfterViewChecked {
  private readonly modal = inject(NgbActiveModal);
  private readonly service = inject(QuickSearchService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  @ViewChild('input', { static: true }) input: ElementRef<HTMLInputElement>;

  readonly query = signal('');
  readonly state = signal<State>('idle');
  readonly groups = signal<QuickSearchGroup[]>([]);
  readonly recent = signal<string[]>(this.service.recent());
  /** index into choices(), -1 = none */
  readonly active = signal(-1);
  /** the query the shown results are for */
  readonly shownQuery = signal('');

  readonly searchable = computed(() => isSearchable(this.query()));
  readonly showRecent = computed(() => !this.searchable() && this.recent().length > 0);

  /** Everything Enter can open, in the order shown, and the sizes of its groups (for Tab). */
  readonly choices = computed<{ list: Choice[], sizes: number[] }>(() => {
    if (this.showRecent()) {
      const list = this.recent().map((query): Choice => ({ kind: 'recent', query }));
      return { list, sizes: [list.length] };
    }
    if (!this.searchable()) {
      return { list: [], sizes: [] };
    }
    // while the next query loads, the previous results stay (no flicker)
    const groups = this.groups();
    const list: Choice[] = groups.flatMap((g) => g.results.map((result): Choice => ({ kind: 'result', result })));
    list.push({ kind: 'all' });
    return { list, sizes: [...groups.map((g) => g.results.length), 1] };
  });

  /** results shown (the "all results" link not counted) */
  readonly resultCount = computed(() => this.groups().reduce((n, g) => n + g.results.length, 0));

  readonly activeId = computed(() => {
    const c = this.choices().list[this.active()];
    return c ? this.choiceId(c) : null;
  });

  private readonly queries = new Subject<string>();
  private scrollPending = false;

  constructor() {
    const destroyRef = inject(DestroyRef);
    this.queries.pipe(
      map((q) => q.trim()),
      debounceTime(DEBOUNCE_MS),
      distinctUntilChanged(),
      // a new query cancels the requests of the previous one
      switchMap((q) => isSearchable(q)
        ? concat(
          of({ q, state: 'loading' as State, groups: null as QuickSearchGroup[] | null }),
          this.service.search(q).pipe(map((groups) => ({ q, state: 'done' as State, groups }))),
        )
        : of({ q, state: 'idle' as State, groups: [] as QuickSearchGroup[] })),
      takeUntilDestroyed(destroyRef),
    ).subscribe(({ q, state, groups }) => {
      this.state.set(state);
      if (groups) {
        this.groups.set(groups);
        this.shownQuery.set(q);
        this.active.set(-1);
      }
    });
  }

  ngAfterViewChecked(): void {
    if (this.scrollPending) {
      this.scrollPending = false;
      const id = this.activeId();
      const el = id ? (this.host.nativeElement as HTMLElement).querySelector(`#${id}`) : null;
      el?.scrollIntoView({ block: 'nearest' });
    }
  }

  onInput(value: string): void {
    this.query.set(value);
    this.active.set(-1);
    this.queries.next(value);
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.isComposing) {
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const c = this.choices().list[this.active()];
      if (c) {
        this.choose(c);
      } else if (this.searchable()) {
        this.choose({ kind: 'all' });
      }
      return;
    }
    const { sizes } = this.choices();
    const next = moveActive(sizes, this.active(), event.key, event.shiftKey);
    if (next === null) {
      return;
    }
    event.preventDefault();
    this.active.set(next);
    this.scrollPending = true;
  }

  choiceId(c: Choice): string {
    if (c.kind === 'result') {
      return c.result.id;
    }
    if (c.kind === 'recent') {
      return `qs-recent-${this.recent().indexOf(c.query)}`;
    }
    return 'qs-all';
  }

  /** index of a result in choices() (for aria-selected and the mouse) */
  indexOf(id: string): number {
    return this.choices().list.findIndex((c) => this.choiceId(c) === id);
  }

  hover(id: string): void {
    this.active.set(this.indexOf(id));
  }

  /** A click on a result link: the router link navigates, the dialog closes. */
  followed(): void {
    this.service.remember(this.query());
    this.modal.close();
  }

  choose(c: Choice): void {
    if (c.kind === 'recent') {
      this.input.nativeElement.value = c.query;
      this.onInput(c.query);
      this.input.nativeElement.focus();
      return;
    }
    const q = this.query().trim();
    this.service.remember(q);
    this.modal.close();
    if (c.kind === 'all') {
      void this.router.navigate(['/search'], { queryParams: { query: q } });
    } else {
      void this.router.navigate([c.result.path], { queryParams: c.result.queryParams });
    }
  }

  clearRecent(): void {
    this.service.forget();
    this.recent.set([]);
    this.active.set(-1);
    this.input.nativeElement.focus();
  }

  close(): void {
    this.modal.dismiss();
  }

  badgeIsKey(badge: string): boolean {
    return badge.startsWith('iplweb.');
  }
}
