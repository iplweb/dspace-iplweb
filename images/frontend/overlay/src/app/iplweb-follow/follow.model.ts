// dspace-iplweb "Follow" button and RSS icon (docs/follow.md): the logic,
// without Angular, so that it can be unit-tested (images/frontend/follow/test).
//
// - follow.rssIcon (default false): upstream's orange RSS icon by search
//   results, recent items and community/collection lists. Hidden, the feeds
//   stay: the OpenSearch service (websvc.opensearch.enable) is untouched and
//   the <link rel="alternate"> tags for feed readers are still added.
// - follow.enabled (default true): "Follow" next to the title of communities
//   and collections, with e-mail notifications (DSpace subscriptions) and the
//   address of the RSS feed to copy.

/** The settings of the follow button and the RSS icon. */
export interface FollowSettings {
  /** the "Follow" button on community and collection pages */
  enabled: boolean;
  /** upstream's RSS icon (ds-rss) */
  rssIcon: boolean;
}

export const FOLLOW_DEFAULTS: Readonly<FollowSettings> = Object.freeze({ enabled: true, rssIcon: false });

/** A boolean setting: config.yml gives booleans, DSPACE_* variables may give strings. */
function flag(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'true') {
      return true;
    }
    if (v === 'false') {
      return false;
    }
  }
  return fallback;
}

/** follow.* of the UI configuration, with defaults. */
export function followSettings(config: unknown): FollowSettings {
  const follow = (config as { follow?: { enabled?: unknown; rssIcon?: unknown } } | null | undefined)?.follow;
  return {
    enabled: flag(follow?.enabled, FOLLOW_DEFAULTS.enabled),
    rssIcon: flag(follow?.rssIcon, FOLLOW_DEFAULTS.rssIcon),
  };
}

/** Whether the OpenSearch service is on (websvc.opensearch.enable, a REST configuration property). */
export function serviceEnabled(values: readonly string[] | undefined): boolean {
  return (values?.[0] ?? '').trim().toLowerCase() === 'true';
}

export type FeedFormat = 'rss' | 'atom';

/**
 * Address of the feed of a community or collection: its newest items first
 * (the order of "recent items"), e.g.
 * https://repo/server/opensearch/search?format=rss&scope=<uuid>&sort=dc.date.accessioned&sort_direction=DESC&query=*
 *
 * restBaseUrl: the public REST address (rest.baseUrl), svcContext:
 * websvc.opensearch.svccontext ("opensearch/search"). Undefined when either is
 * missing.
 */
export function feedUrl(restBaseUrl: string | undefined, svcContext: string | undefined, scope: string | undefined,
                        format: FeedFormat = 'rss'): string | undefined {
  const base = (restBaseUrl ?? '').trim().replace(/\/+$/, '');
  const context = (svcContext ?? '').trim().replace(/^\/+|\/+$/g, '');
  if (!base || !context) {
    return undefined;
  }
  const params = [`format=${format}`];
  if (scope) {
    params.push(`scope=${encodeURIComponent(scope)}`);
  }
  params.push('sort=dc.date.accessioned', 'sort_direction=DESC', 'query=*');
  return `${base}/${context}?${params.join('&')}`;
}

/** Attribute marking the <link> tags of the follow button (the patched ds-rss keeps away from them). */
export const FEED_LINK_ATTR = 'data-iplweb-feed';
/** Attribute the patched ds-rss puts on its own <link> tags (follow/build.js). */
export const RSS_LINK_ATTR = 'data-ds-rss';

/** A <link> tag of the page head (LinkHeadService). */
export type HeadLink = Record<string, string>;

/**
 * The autodiscovery tags of a community or collection feed: feed readers and
 * browser extensions find the feed in the page head, also when the RSS icon is
 * hidden.
 */
export function feedLinks(name: string, rssUrl: string | undefined, atomUrl: string | undefined): HeadLink[] {
  const title = (name || '').trim();
  const links: HeadLink[] = [];
  if (rssUrl) {
    links.push({ rel: 'alternate', type: 'application/rss+xml', title: title ? `${title} (RSS)` : 'RSS', href: rssUrl, [FEED_LINK_ATTR]: 'rss' });
  }
  if (atomUrl) {
    links.push({ rel: 'alternate', type: 'application/atom+xml', title: title ? `${title} (Atom)` : 'Atom', href: atomUrl, [FEED_LINK_ATTR]: 'atom' });
  }
  return links;
}

/** What the e-mail part of the menu offers. */
export type EmailState =
  /** not known yet (the menu was just opened) */
  | 'loading'
  /** not logged in: a hint and a "Log in" link */
  | 'anonymous'
  /** logged in, but DSpace does not allow a subscription here */
  | 'unavailable'
  /** logged in, no subscription yet */
  | 'subscribe'
  /** logged in, subscribed: change or cancel it */
  | 'manage';

export function emailState(authenticated: boolean | undefined, canSubscribe?: boolean, subscribed?: boolean): EmailState {
  if (authenticated === undefined) {
    return 'loading';
  }
  if (!authenticated) {
    return 'anonymous';
  }
  if (canSubscribe === undefined || (canSubscribe && subscribed === undefined)) {
    return 'loading';
  }
  if (!canSubscribe) {
    return 'unavailable';
  }
  return subscribed ? 'manage' : 'subscribe';
}

/**
 * Where to come back after logging in: the current page, without a fragment.
 * Only a path of this site (no other origin, no protocol-relative "//host").
 */
export function returnPath(current: string | undefined): string {
  const path = (current ?? '').split('#')[0];
  if (!path.startsWith('/') || path.startsWith('//')) {
    return '/';
  }
  return path;
}

/** The parts of `navigator` used for copying (a stub in the tests). */
export interface ClipboardNavigator {
  clipboard?: { writeText?: (text: string) => Promise<void> };
}

/** Errors writeText() rejects with when copying is not allowed (permissions, document not focused, insecure page). */
const COPY_REFUSED = new Set(['NotAllowedError', 'SecurityError', 'InvalidStateError']);

/**
 * Copies text with the Clipboard API. False when the browser has no Clipboard
 * API (plain http, old browsers) or refuses: the caller shows the address to
 * be copied by hand. Other errors are bugs and are re-thrown.
 */
export async function copyToClipboard(nav: ClipboardNavigator | undefined, text: string): Promise<boolean> {
  const write = nav?.clipboard?.writeText;
  if (typeof write !== 'function') {
    return false;
  }
  try {
    await write.call(nav!.clipboard, text);
    return true;
  } catch (error) {
    const name = (error as { name?: unknown })?.name;
    if (typeof name === 'string' && COPY_REFUSED.has(name)) {
      return false;
    }
    throw error;
  }
}

/**
 * Where the menu opens: below, aligned to the button's right edge, else below
 * left-aligned, else above (ngbDropdown takes the first that fits the
 * viewport; Popper's preventOverflow shifts it inside the screen).
 */
export const MENU_PLACEMENT = ['bottom-end', 'bottom-start', 'top-end', 'top-start'] as const;
