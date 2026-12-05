// dspace-iplweb appearance: reading and publishing themes through the REST API
// (administrators only; the backend checks the rights on every PATCH).
//
//   published theme   Site field dspace.cms.theme (one value, no language)
//   history           field dspace.cms.theme-history on the "Administrator"
//                     group, newest first, at most HISTORY_SIZE values. The Site
//                     object is loaded with all its metadata on every page
//                     (and embedded in server-rendered HTML), so the history
//                     lives on an object only administrators can read.
import {
  HttpClient,
  HttpErrorResponse,
} from '@angular/common/http';
import {
  inject,
  Injectable,
} from '@angular/core';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { SiteDataService } from '@dspace/core/data/site-data.service';
import {
  firstValueFrom,
} from 'rxjs';

import { THEME_FIELD } from '../appearance.service';

export const HISTORY_FIELD = 'dspace.cms.theme-history';
export const HISTORY_SIZE = 20;

interface MetadataValueRest {
  value: string;
  language: string | null;
}

interface DsoRest {
  uuid: string;
  name?: string;
  metadata: Record<string, MetadataValueRest[]>;
  _links: { self: { href: string } };
}

interface PatchOp {
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: unknown;
}

export interface HistoryEntry {
  /** raw JSON as stored */
  json: string;
  savedAt?: string;
  savedBy?: string;
  name?: string;
  note?: string;
}

@Injectable({ providedIn: 'root' })
export class AppearanceStoreService {
  private readonly http = inject(HttpClient);
  private readonly appConfig: AppConfig = inject(APP_CONFIG);
  private readonly siteService = inject(SiteDataService);

  private get api(): string {
    return `${this.appConfig.rest.baseUrl.replace(/\/$/, '')}/api`;
  }

  /** The Site object, fresh from the backend (not from the UI's cache). */
  async site(): Promise<DsoRest> {
    const list = await firstValueFrom(this.http.get<{ _embedded: { sites: DsoRest[] } }>(`${this.api}/core/sites`));
    return list._embedded.sites[0];
  }

  /** Published theme JSON, or null. */
  async published(): Promise<string | null> {
    const site = await this.site();
    return site.metadata[THEME_FIELD]?.[0]?.value || null;
  }

  /** The "Administrator" group, which holds the history. */
  private async adminGroup(): Promise<DsoRest> {
    const res = await firstValueFrom(this.http.get<{ _embedded?: { groups: DsoRest[] } }>(
      `${this.api}/eperson/groups/search/byMetadata`, { params: { query: 'Administrator', size: '20' } }));
    const group = (res._embedded?.groups ?? []).find((g) => g.name === 'Administrator');
    if (!group) {
      throw new Error('the "Administrator" group was not found');
    }
    return group;
  }

  async history(): Promise<HistoryEntry[]> {
    const group = await this.adminGroup();
    return (group.metadata[HISTORY_FIELD] ?? []).map((v) => this.entry(v.value));
  }

  private entry(json: string): HistoryEntry {
    try {
      const data = JSON.parse(json);
      return { json, savedAt: data?.meta?.savedAt, savedBy: data?.meta?.savedBy, note: data?.meta?.note, name: data?.name };
    } catch (e) {
      if (e instanceof SyntaxError) {
        return { json };
      }
      throw e;
    }
  }

  private patch(dso: DsoRest, ops: PatchOp[]): Promise<DsoRest> {
    return firstValueFrom(this.http.patch<DsoRest>(dso._links.self.href, ops, {
      headers: { 'Content-Type': 'application/json-patch+json' },
    }));
  }

  /** Operations replacing all values of a field (works whether the field has values or not). */
  private replaceField(dso: DsoRest, field: string, values: string[]): PatchOp[] {
    const ops: PatchOp[] = [];
    if (dso.metadata[field]?.length) {
      ops.push({ op: 'remove', path: `/metadata/${field}` });
    }
    for (const value of values) {
      ops.push({ op: 'add', path: `/metadata/${field}/-`, value: { value, language: null } });
    }
    return ops;
  }

  /**
   * Publish a theme (JSON text; null/empty = remove the theme). The previous
   * published theme goes into the history. Returns a warning when the theme
   * was published but the history could not be updated.
   */
  async publish(json: string | null): Promise<string | null> {
    const site = await this.site();
    const previous = site.metadata[THEME_FIELD]?.[0]?.value || null;
    const ops = this.replaceField(site, THEME_FIELD, json ? [json] : []);
    if (ops.length) {
      await this.patch(site, ops);
    }
    this.siteService.setStale();
    if (!previous || previous === json) {
      return null;
    }
    try {
      const group = await this.adminGroup();
      const old = (group.metadata[HISTORY_FIELD] ?? []).map((v) => v.value).filter((v) => v !== previous);
      await this.patch(group, this.replaceField(group, HISTORY_FIELD, [previous, ...old].slice(0, HISTORY_SIZE)));
      return null;
    } catch (e) {
      // The theme is published at this point; report why the history was not kept.
      if (e instanceof HttpErrorResponse) {
        return `${e.status} ${e.statusText}`;
      }
      if (e instanceof Error) {
        return e.message;
      }
      throw e;
    }
  }
}
