import {
  LEGACY_TYPE_ROUTE_PREFIXES,
  TYPE_ROUTE_PREFIX,
} from "@repo/api/src/types/document";
import { isReservedOrgSlug } from "@repo/api/src/types/reserved-slugs";
import { MY_ARTIFACTS_NAV_PATH } from "@repo/app/shared/lib/my-artifacts-nav";
import {
  SETTINGS_INTEGRATION_CALLBACK_PARAMS,
  SettingsTab,
} from "@/app/(authenticated)/[orgSlug]/settings/settings-tabs";
import {
  LEGACY_ISSUE_LIST_ROUTE_SEGMENTS,
  resolveLegacyDocumentRouteRewrite,
} from "./legacy-document-route-redirects";

const MY_ARTIFACTS_ROUTE_SEGMENT = MY_ARTIFACTS_NAV_PATH.slice(1);

const DOCUMENT_ROUTE_DIRECTORIES: string[] = [
  ...Object.values(TYPE_ROUTE_PREFIX),
  ...Object.values(LEGACY_TYPE_ROUTE_PREFIXES).flat(),
].filter((prefix): prefix is string => Boolean(prefix));

const AUTHENTICATED_ROUTE_DIRECTORIES = new Set<string>([
  MY_ARTIFACTS_ROUTE_SEGMENT,
  "my-tasks",
  "inbox",
  "loops",
  "agents",
  "teams",
  "build",
  "settings",
  "search",
  "users",
  "dashboard",
  "insights",
  "branches",
  "organization",
  "sessions",
  ...DOCUMENT_ROUTE_DIRECTORIES,
]);

const FIRST_SEGMENT_INDEX = 1;
const SECOND_SEGMENT_INDEX = 2;

type RetiredListRouteSuccessor = {
  segment: string;
  searchParams?: Readonly<Record<string, string>>;
  overriddenSearchParams?: readonly string[];
};

export type RetiredRouteSearchParamOverlay = {
  set: Readonly<Record<string, string>>;
  remove: readonly string[];
};

const RETIRED_LIST_ROUTE_SUCCESSORS = new Map<
  string,
  RetiredListRouteSuccessor
>([
  ["loops", { segment: "sessions" }],
  ["my-tasks", { segment: MY_ARTIFACTS_ROUTE_SEGMENT }],
  [
    "organization",
    {
      segment: "settings",
      searchParams: { tab: SettingsTab.Organization },
      overriddenSearchParams: SETTINGS_INTEGRATION_CALLBACK_PARAMS,
    },
  ],
]);

export function requiresOrgSlugResolution(pathname: string): boolean {
  const firstSegment = pathname.split("/")[FIRST_SEGMENT_INDEX];
  if (!firstSegment) {
    return false;
  }
  if (isReservedOrgSlug(firstSegment)) {
    return false;
  }
  return AUTHENTICATED_ROUTE_DIRECTORIES.has(firstSegment);
}

export const RedirectStatus = {
  Temporary: 302,
  Permanent: 308,
} as const;
export type RedirectStatus =
  (typeof RedirectStatus)[keyof typeof RedirectStatus];

export type AppRouteRedirect = {
  pathname: string;
  status: RedirectStatus;
};

/**
 * Resolve the pathname this request should be redirected to and the status to
 * redirect it with, or `null` when it is already canonical and no redirect is
 * warranted.
 *
 * The status rides along with the pathname rather than being decided by the
 * caller because only this function knows WHICH rewrites it applied, and that is
 * what the choice turns on (see {@link RedirectStatus}). The proxy issued a flat
 * 302 for every redirect before ISS-4570, which contradicted FEA-3955's spec;
 * the fix could not be a one-character edit at the `NextResponse.redirect` call
 * because the same call serves both kinds.
 *
 * Two rewrites compose here, in one pass, so a legacy link costs ONE redirect
 * rather than one per rewrite:
 *
 * 1. **Legacy document routes.** A legacy detail prefix (`/prds/:slug`,
 *    `/implementation-plans/:slug`, `/issues/:slug`, `/features/:slug`) goes to
 *    `/documents/:slug` (ISS-12855), and the bare `/features` list goes to
 *    `/issues` (FEA-4137, which renamed the Feature artifact to Issue). Legacy
 *    links — Slack unfurls, MCP-emitted URLs, PR bodies, external bookmarks —
 *    must keep resolving, so each rename is a redirect, not a removal
 *    (`legacy-document-route-redirects.ts`).
 *
 *    This belongs HERE, in the proxy, and NOT in a `redirect()`-only Server
 *    Component page. That page also exported an async `generateMetadata` which
 *    awaited `headers()` plus a `fetch` for OG tags; the metadata await commits
 *    the response before the page's `redirect()` throws, so Next could no
 *    longer send a redirect status and degraded it to an in-stream client-side
 *    RSC redirect. Performing that took Next's `AppRouter` MPA branch
 *    (`location.replace()` then `throw unresolvedThenable`), truncating
 *    AppRouter's hook list mid-render — every legacy link died on React error
 *    #310 and rendered the root error boundary instead of navigating. A proxy
 *    redirect runs before any rendering, so it cannot degrade that way. Do NOT
 *    move this back into a page, and do NOT drop the alias (compat window;
 *    removal is human-approval-gated).
 *
 * 2. **Org-slug prefix.** A bare `/my-artifacts` becomes `/{orgSlug}/my-artifacts`.
 *
 * Rewrite 1 is permanent only for the `/features` alias; rewrite 2 — and
 * therefore any request that needs both — is not. `/features/ISS-6` is ONE URL
 * shared by every user and resolves to each caller's own org, so a cached 308 on
 * it would send the next org's members somewhere they cannot read.
 *
 * The legacy `FEA-###` slug is deliberately NOT rewritten to its canonical
 * `ISS-###` form here, preserving the choice #3886 documented. `findBySlug`
 * matches `slug: { in: expandSlugAliases(slug) }` — set membership, not ordered
 * fallback — so both forms resolve the same row and canonicalizing the URL buys
 * nothing but costs a second redirect on `/issues/FEA-###` links that work
 * today. ISS-4405 decided to preserve that alias contract for this work.
 *
 * Two collisions make the route-directory position ambiguous, and both are
 * resolved before any rename is applied:
 *
 * - `features` is a legal ORG slug, so `/features/...` is only a legacy route
 *   when the first segment is not the caller's own org. Guessing from the
 *   segment text rewrote a document slug (`/prds/features` → `/prds/issues`)
 *   and looped an org literally named `features`.
 * - Reserved top-level routes are Clerk catch-alls (`/sign-in/[[...sign-in]]`),
 *   not org-scoped app routes, so nothing inside them is a document route —
 *   without this, `/sign-in/features` was rewritten to `/sign-in/issues` and
 *   never reached the sign-in page.
 *
 * The path is query-aware only for empty Search: the caller redirects to a
 * clone of the incoming URL, so unrelated query keys still survive untouched.
 *
 * @param orgSlug The caller's active org slug, or `null` when unresolved (no
 *   active org, or {@link requiresOrgSlugResolution} said it was not needed).
 */
export function resolveRedirect(
  pathname: string,
  orgSlug: string | null,
  searchParams?: URLSearchParams
): AppRouteRedirect | null {
  const segments = pathname.split("/");
  const firstSegment = segments[FIRST_SEGMENT_INDEX];

  if (!firstSegment || isReservedOrgSlug(firstSegment)) {
    return null;
  }

  const { firstSegmentIsRouteDirectory, routeSegmentIndex } =
    resolveRouteSegmentPosition(segments, orgSlug);

  const routeSegment = segments[routeSegmentIndex];
  if (
    routeSegment === "search" &&
    searchParams &&
    isBlankSearchValue(searchParams.get("q")) &&
    isBlankSearchValue(searchParams.get("tagId"))
  ) {
    segments[routeSegmentIndex] = MY_ARTIFACTS_ROUTE_SEGMENT;
  }
  const legacyRewrite = resolveLegacyDocumentRouteRewrite(
    segments,
    routeSegmentIndex
  );
  if (legacyRewrite) {
    segments[routeSegmentIndex] = legacyRewrite.segment;
  }
  const renamedLegacyIssueRoute = legacyRewrite?.permanent ?? false;

  const successor = resolveRetiredListSuccessor(pathname, orgSlug);
  if (successor) {
    segments[routeSegmentIndex] = successor.segment;
  }

  let targetPathname = segments.join("/");
  if (firstSegmentIsRouteDirectory && orgSlug) {
    targetPathname = `/${orgSlug}${targetPathname}`;
  }

  if (targetPathname === pathname) {
    return null;
  }

  return {
    pathname: targetPathname,
    status:
      renamedLegacyIssueRoute && !firstSegmentIsRouteDirectory
        ? RedirectStatus.Permanent
        : RedirectStatus.Temporary,
  };
}

function isTrailingListSegment(
  segments: string[],
  routeSegmentIndex: number
): boolean {
  const nextSegment = segments[routeSegmentIndex + 1];
  return nextSegment === undefined || nextSegment === "";
}

function isBlankSearchValue(value: string | null): boolean {
  return value === null || value.trim() === "";
}

export function shouldRewriteLegacyIssueUnfurl(
  pathname: string,
  orgSlug: string | null,
  userAgent: string | null
): boolean {
  if (!userAgent?.toLowerCase().includes("slackbot")) {
    return false;
  }

  const segments = pathname.split("/");
  const firstSegment = segments[FIRST_SEGMENT_INDEX];
  if (!firstSegment || isReservedOrgSlug(firstSegment)) {
    return false;
  }

  const { routeSegmentIndex } = resolveRouteSegmentPosition(segments, orgSlug);
  const routeSegment = segments[routeSegmentIndex];

  return Boolean(
    routeSegment && LEGACY_ISSUE_LIST_ROUTE_SEGMENTS.has(routeSegment)
  );
}

function resolveRetiredListSuccessor(
  pathname: string,
  orgSlug: string | null
): RetiredListRouteSuccessor | null {
  const segments = pathname.split("/");
  const firstSegment = segments[FIRST_SEGMENT_INDEX];
  if (!firstSegment || isReservedOrgSlug(firstSegment)) {
    return null;
  }

  const { routeSegmentIndex } = resolveRouteSegmentPosition(segments, orgSlug);

  const routeSegment = segments[routeSegmentIndex];
  const successor = routeSegment
    ? RETIRED_LIST_ROUTE_SUCCESSORS.get(routeSegment)
    : undefined;
  if (!(successor && isTrailingListSegment(segments, routeSegmentIndex))) {
    return null;
  }

  return successor;
}

export function resolveRedirectSearchParams(
  pathname: string,
  orgSlug: string | null
): RetiredRouteSearchParamOverlay | null {
  const successor = resolveRetiredListSuccessor(pathname, orgSlug);
  const set = successor?.searchParams;
  const remove = successor?.overriddenSearchParams;
  if (!(set || remove)) {
    return null;
  }
  return { set: set ?? {}, remove: remove ?? [] };
}

function isBareRetiredRouteSource(segments: string[]): boolean {
  const firstSegment = segments[FIRST_SEGMENT_INDEX];
  return Boolean(
    firstSegment &&
      RETIRED_LIST_ROUTE_SUCCESSORS.has(firstSegment) &&
      isTrailingListSegment(segments, FIRST_SEGMENT_INDEX)
  );
}

type RouteSegmentPosition = {
  firstSegmentIsRouteDirectory: boolean;
  routeSegmentIndex: number;
};

function resolveRouteSegmentPosition(
  segments: string[],
  orgSlug: string | null
): RouteSegmentPosition {
  const firstSegment = segments[FIRST_SEGMENT_INDEX];
  const firstSegmentIsRouteDirectory = Boolean(
    firstSegment &&
      AUTHENTICATED_ROUTE_DIRECTORIES.has(firstSegment) &&
      (firstSegment !== orgSlug || isBareRetiredRouteSource(segments))
  );

  return {
    firstSegmentIsRouteDirectory,
    routeSegmentIndex: firstSegmentIsRouteDirectory
      ? FIRST_SEGMENT_INDEX
      : SECOND_SEGMENT_INDEX,
  };
}
