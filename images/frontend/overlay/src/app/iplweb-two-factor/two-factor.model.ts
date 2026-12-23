// dspace-iplweb two-factor login (docs/two-factor.md): the parts without
// Angular, tested in images/frontend/two-factor/test.

/** The second step of a login or of a confirmation, as the backend asks for it. */
export interface SecondStep {
  ticket: string | null;
  /** totp, key, recovery */
  methods: string[];
  /** WebAuthn request options, when the account has security keys */
  publicKey: any | null;
  error: string | null;
}

export interface TwoFactorKey {
  id: string;
  name: string;
  created: string;
  lastUsed: string | null;
}

/** GET /api/iplweb/two-factor */
export interface TwoFactorState {
  enabled: boolean;
  /** false: logged in through another service, which is not asked for the second step */
  passwordLogin: boolean;
  active: boolean;
  totp: boolean;
  recoveryCodes: number;
  keys: TwoFactorKey[];
}

/** The answer of totp/start, keys/start and confirm. */
export interface Started {
  ticket: string;
  secret?: string;
  qr?: string[];
  publicKey?: any;
}

export type TwoFactorAction = 'app' | 'app-remove' | 'key' | 'key-remove' | 'codes' | 'off';

/** The REST call of each action, and the text that explains what will happen. */
export const ACTIONS: Record<TwoFactorAction, { path: string; note?: string }> = {
  'app': { path: 'totp/start' },
  'app-remove': { path: 'totp/remove', note: 'iplweb.two-factor.confirm.last' },
  'key': { path: 'keys/start' },
  'key-remove': { path: 'keys/remove', note: 'iplweb.two-factor.confirm.last' },
  'codes': { path: 'recovery-codes', note: 'iplweb.two-factor.confirm.codes' },
  'off': { path: 'disable', note: 'iplweb.two-factor.confirm.off' },
};

const KNOWN_ERRORS = ['invalid', 'locked', 'expired', 'limit', 'password'];

/** The translation key of the backend's reason for a refusal. */
export function errorKey(error: unknown): string {
  return `iplweb.two-factor.error.${KNOWN_ERRORS.includes(error as string) ? error : 'failed'}`;
}

function bytes(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function base64url(buffer: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The X-DSpace-Two-Factor header of a refused login; null without it, or when it cannot be read. */
export function parseSecondStep(header: string | null | undefined): SecondStep | null {
  if (!header) {
    return null;
  }
  let body: any;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes(header)));
  } catch (e) {
    console.warn('two-factor login: unreadable answer of the server:', e);
    return null;
  }
  return {
    ticket: typeof body?.ticket === 'string' ? body.ticket : null,
    methods: Array.isArray(body?.methods) ? body.methods : [],
    publicKey: body?.publicKey ?? null,
    error: typeof body?.error === 'string' ? body.error : null,
  };
}

const descriptors = (list: any[] | undefined) => (list ?? []).map((d) => ({ ...d, id: bytes(d.id) }));

/** The backend's options (JSON) as navigator.credentials.get() takes them. */
export function requestOptions(json: any): any {
  return { ...json, challenge: bytes(json.challenge), allowCredentials: descriptors(json.allowCredentials) };
}

/** The backend's options (JSON) as navigator.credentials.create() takes them. */
export function creationOptions(json: any): any {
  return {
    ...json,
    challenge: bytes(json.challenge),
    user: { ...json.user, id: bytes(json.user.id) },
    excludeCredentials: descriptors(json.excludeCredentials),
  };
}

/** The key's answer to a request, as JSON for the backend. */
export function assertionJson(c: any): string {
  return JSON.stringify({
    type: c.type,
    id: c.id,
    response: {
      authenticatorData: base64url(c.response.authenticatorData),
      clientDataJSON: base64url(c.response.clientDataJSON),
      signature: base64url(c.response.signature),
      userHandle: c.response.userHandle?.byteLength ? base64url(c.response.userHandle) : null,
    },
    clientExtensionResults: c.getClientExtensionResults(),
  });
}

/** A new key, as JSON for the backend. */
export function credentialJson(c: any): string {
  return JSON.stringify({
    type: c.type,
    id: c.id,
    response: {
      attestationObject: base64url(c.response.attestationObject),
      clientDataJSON: base64url(c.response.clientDataJSON),
      transports: c.response.getTransports?.() ?? [],
    },
    clientExtensionResults: c.getClientExtensionResults(),
  });
}

/** The QR code: the SVG path of the backend's rows of 0 and 1, and the side of the drawing. */
export function qrPath(rows: string[]): { size: number; path: string } {
  const margin = 4; // the quiet zone the standard asks for
  return {
    size: rows.length + 2 * margin,
    path: rows.flatMap((row, y) => [...row.matchAll(/1+/g)]
      .map((m) => `M${m.index + margin} ${y + margin}h${m[0].length}v1h-${m[0].length}z`)).join(''),
  };
}

/** The app's key in groups of four characters. */
export function grouped(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}
