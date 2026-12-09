export const AllowedLinkScheme = {
  Http: "http",
  Https: "https",
  Mailto: "mailto",
} as const;

export type AllowedLinkScheme =
  (typeof AllowedLinkScheme)[keyof typeof AllowedLinkScheme];

const ALLOWED_LINK_SCHEME_VALUES: ReadonlySet<string> = new Set(
  Object.values(AllowedLinkScheme)
);

export function isAllowedLinkScheme(
  scheme: string
): scheme is AllowedLinkScheme {
  return ALLOWED_LINK_SCHEME_VALUES.has(scheme);
}

const SCHEME_REGEX = /^([a-z][a-z0-9+.-]*):/i;

const MAX_LEADING_STRIP_CODE_POINT = 0x20;

const ASCII_TAB_OR_NEWLINE_REGEX = /[\t\n\r]/g;

function normalizeForSchemeDetection(url: string): string {
  let start = 0;
  while (
    start < url.length &&
    url.charCodeAt(start) <= MAX_LEADING_STRIP_CODE_POINT
  ) {
    start += 1;
  }
  return url.slice(start).replace(ASCII_TAB_OR_NEWLINE_REGEX, "");
}

/**
 * Link-protocol policy for the Tiptap Link mark's `isAllowedUri` hook.
 *
 * Pins the allowed schemes so the policy can't silently change across Tiptap
 * upgrades. `isAllowedUri` is the real XSS gate in Tiptap v3 — it guards
 * setLink, toggleLink, paste, parseHTML and renderHTML — so applying it here is
 * defense-in-depth that also covers non-toolbar callers (e.g. programmatic API
 * consumers).
 *
 * @param url - The candidate href.
 * @param defaultValidate - Tiptap's built-in validator, used for schemeless
 *   URLs so relative/fragment links keep working.
 */
export function isAllowedLinkUri(
  url: string,
  defaultValidate: (url: string) => boolean
): boolean {
  const scheme = normalizeForSchemeDetection(url)
    .match(SCHEME_REGEX)?.[1]
    ?.toLowerCase();
  if (scheme && !isAllowedLinkScheme(scheme)) {
    return false;
  }
  return defaultValidate(url);
}
