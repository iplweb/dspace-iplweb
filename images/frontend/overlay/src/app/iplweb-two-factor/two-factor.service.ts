// dspace-iplweb two-factor login (docs/two-factor.md): requests to the REST
// API and to the browser's security keys. HttpClient to the REST API's own
// address, so DSpace's interceptors add the user's token and the CSRF token.
import {
  HttpClient,
  HttpHeaders,
} from '@angular/common/http';
import {
  inject,
  Injectable,
} from '@angular/core';
import {
  APP_CONFIG,
  AppConfig,
} from '@dspace/config/app-config.interface';
import { AuthStatus } from '@dspace/core/auth/models/auth-status.model';
import { Observable } from 'rxjs';

import {
  assertionJson,
  creationOptions,
  credentialJson,
  requestOptions,
  TwoFactorState,
} from './two-factor.model';

/** This browser (or an address without HTTPS) has no security keys. */
export class KeysUnsupportedError extends Error {}

@Injectable({ providedIn: 'root' })
export class TwoFactorService {
  private readonly http = inject(HttpClient);
  private readonly appConfig: AppConfig = inject(APP_CONFIG);

  private get api(): string {
    return `${this.appConfig.rest.baseUrl.replace(/\/$/, '')}/api`;
  }

  /** The second step of a login; the auth interceptor turns the answer into an AuthStatus. */
  login$(ticket: string, answer: { code?: string; assertion?: string }): Observable<AuthStatus> {
    return this.form<AuthStatus>('authn/login', {
      twoFactorTicket: ticket,
      twoFactorCode: answer.code,
      twoFactorAssertion: answer.assertion,
    });
  }

  state$(): Observable<TwoFactorState> {
    return this.http.get<TwoFactorState>(`${this.api}/iplweb/two-factor`);
  }

  /** A POST under /api/iplweb/two-factor; empty fields are left out. */
  post$<T>(path: string, fields: Record<string, string | null | undefined> = {}): Observable<T> {
    return this.form<T>(`iplweb/two-factor/${path}`, fields);
  }

  /** For administrators: does this account have the second step? */
  ofUser$(uuid: string): Observable<{ enabled: boolean; active: boolean }> {
    return this.http.get<{ enabled: boolean; active: boolean }>(`${this.api}/iplweb/two-factor/users/${uuid}`);
  }

  /** The key's answer to the request of the backend, as JSON. */
  async useKey(publicKey: any): Promise<string> {
    this.requireKeys();
    return assertionJson(await navigator.credentials.get({ publicKey: requestOptions(publicKey) }));
  }

  /** A new key, as JSON. */
  async createKey(publicKey: any): Promise<string> {
    this.requireKeys();
    return credentialJson(await navigator.credentials.create({ publicKey: creationOptions(publicKey) }));
  }

  private requireKeys(): void {
    if (!window.PublicKeyCredential || !navigator.credentials) {
      throw new KeysUnsupportedError();
    }
  }

  private form<T>(path: string, fields: Record<string, string | null | undefined>): Observable<T> {
    const body = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      if (value) {
        body.set(name, value);
      }
    }
    return this.http.post<T>(`${this.api}/${path}`, body.toString(), {
      headers: new HttpHeaders({ 'Content-Type': 'application/x-www-form-urlencoded' }),
    });
  }
}
