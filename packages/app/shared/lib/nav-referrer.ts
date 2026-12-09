export const NAV_FROM_PARAM = "from";

export const NavReferrerSurface = {
  Session: "session",
  Branch: "branch",
  Inbox: "inbox",
} as const;
export type NavReferrerSurface =
  (typeof NavReferrerSurface)[keyof typeof NavReferrerSurface];

export function resolveNavReferrerSurface(
  raw: string | null | undefined
): NavReferrerSurface | undefined {
  if (
    raw === NavReferrerSurface.Session ||
    raw === NavReferrerSurface.Branch ||
    raw === NavReferrerSurface.Inbox
  ) {
    return raw;
  }
  return undefined;
}

export function withNavReferrer(
  href: string,
  surface: NavReferrerSurface
): string {
  const separator = href.includes("?") ? "&" : "?";
  return `${href}${separator}${NAV_FROM_PARAM}=${surface}`;
}
