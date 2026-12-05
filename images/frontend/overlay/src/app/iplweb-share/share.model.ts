// dspace-iplweb share button (docs/share.md): the logic, without Angular, so
// that it can be unit-tested (images/frontend/share/test).
//
// No third-party script and no tracking: the button either opens the
// system's share sheet (Web Share API, navigator.share) or copies the link to
// the clipboard (with a selectable address when copying is not possible).

/** What is shared. */
export interface ShareData {
  title: string;
  url: string;
}

/** The parts of `navigator` the button uses (a stub in the tests). */
export interface ShareNavigator {
  share?: (data: { title?: string; url?: string; text?: string }) => Promise<void>;
  canShare?: (data: { title?: string; url?: string; text?: string }) => boolean;
  clipboard?: { writeText?: (text: string) => Promise<void> };
}

/** Result of the system share sheet. */
export type NativeShareResult =
  /** shared (or at least handed over to the system) */
  | 'shared'
  /** the visitor closed the sheet: nothing more to do */
  | 'cancelled'
  /** the browser refused: show our own menu instead */
  | 'fallback';

/** DSpace's default prefix: such handles do not resolve at hdl.handle.net. */
const UNREGISTERED_PREFIX = '123456789';

/**
 * Whether the system share sheet is there: phones and tablets, Safari on
 * macOS and iOS, Chrome and Edge on Windows, ChromeOS and Android. Desktop
 * Firefox and Chrome on Linux have no navigator.share.
 */
export function canShareNatively(nav: ShareNavigator | undefined, data: ShareData): boolean {
  if (!nav || typeof nav.share !== 'function') {
    return false;
  }
  // canShare is missing in some browsers that do have share(): assume yes
  return typeof nav.canShare !== 'function' || nav.canShare({ title: data.title, url: data.url });
}

/** Errors navigator.share() rejects with, by the specification. */
const SHARE_REFUSED = new Set(['NotAllowedError', 'InvalidStateError', 'DataError', 'TypeError', 'NotSupportedError']);

/**
 * Opens the system share sheet. The visitor closing it (AbortError) is not an
 * error; a refusal of the browser (e.g. no user activation, a sheet already
 * open) asks for the fallback menu. Anything else is a bug and is re-thrown.
 */
export async function shareNatively(nav: ShareNavigator, data: ShareData): Promise<NativeShareResult> {
  try {
    await nav.share!({ title: data.title, url: data.url });
    return 'shared';
  } catch (error) {
    const name = (error as { name?: unknown })?.name;
    if (name === 'AbortError') {
      return 'cancelled';
    }
    if (typeof name === 'string' && SHARE_REFUSED.has(name)) {
      return 'fallback';
    }
    throw error;
  }
}

/** Errors of the Clipboard API meaning "not allowed here" (permission, focus, insecure page). */
const CLIPBOARD_REFUSED = new Set(['NotAllowedError', 'SecurityError', 'AbortError', 'DataError']);

/**
 * Copies text with the Clipboard API. false when the API is missing (pages
 * served over plain http, old browsers) or refused; the caller then shows
 * the address to be copied by hand.
 */
export async function copyToClipboard(nav: ShareNavigator | undefined, text: string): Promise<boolean> {
  const write = nav?.clipboard?.writeText;
  if (typeof write !== 'function') {
    return false;
  }
  try {
    await write.call(nav!.clipboard, text);
    return true;
  } catch (error) {
    const name = (error as { name?: unknown })?.name;
    if (typeof name === 'string' && CLIPBOARD_REFUSED.has(name)) {
      return false;
    }
    throw error;
  }
}

/** mailto: link with the title as the subject and the address in the body. */
export function mailtoHref(data: ShareData): string {
  const body = data.title ? `${data.title}\n${data.url}` : data.url;
  return `mailto:?subject=${encodeURIComponent(data.title)}&body=${encodeURIComponent(body)}`;
}

/** The page address without the query and the fragment (no search terms in a shared link). */
export function cleanLocation(href: string): string {
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  return url.toString();
}

/**
 * The persistent address of a DSpace object from its dc.identifier.uri values:
 * the one that ends with the object's own handle (DSpace writes
 * handle.canonical.prefix + handle there: https://hdl.handle.net/… with a
 * registered prefix, <site>/handle/… otherwise). Taken only from
 * hdl.handle.net (not with the default prefix 123456789, which does not
 * resolve) or from this site's own host: items imported from another
 * installation keep that installation's addresses, which may not work.
 */
export function persistentUrl(
  uris: readonly string[],
  handle: string | null | undefined,
  siteUrl: string,
): string | undefined {
  const own = (handle ?? '').trim();
  if (!own) {
    return undefined;
  }
  const site = new URL(siteUrl);
  for (const raw of uris) {
    const uri = (raw ?? '').trim();
    let url: URL;
    try {
      url = new URL(uri);
    } catch (error) {
      if (error instanceof TypeError) {
        continue; // not an absolute address
      }
      throw error;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      continue;
    }
    if (!url.pathname.replace(/\/+$/, '').endsWith(`/${own}`)) {
      continue;
    }
    if (url.hostname === 'hdl.handle.net') {
      if (own.startsWith(`${UNREGISTERED_PREFIX}/`)) {
        continue;
      }
      url.protocol = 'https:';
      return url.toString();
    }
    if (url.host === site.host) {
      url.protocol = site.protocol;
      return url.toString();
    }
  }
  return undefined;
}

/** What to share: the persistent address when there is one, else the page. */
export function shareTarget(
  title: string,
  location: string,
  dso?: { uris: readonly string[]; handle?: string | null },
): ShareData {
  const url = (dso && persistentUrl(dso.uris, dso.handle, location)) || cleanLocation(location);
  return { title: (title ?? '').trim(), url };
}
