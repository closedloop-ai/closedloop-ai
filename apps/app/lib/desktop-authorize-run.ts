import { isPostHogIngestPath } from "@repo/analytics/posthog-ingest-proxy";
import { ACCEPT_INVITATION_PATHNAME } from "@repo/api/src/types/accept-invitation";
import { fromBase64Url, toBase64Url } from "@repo/api/src/types/base64url";
import {
  DESKTOP_AUTHORIZE_PATHNAME,
  DESKTOP_AUTHORIZE_QUERY_PARAMS,
  DESKTOP_AUTHORIZE_RUN_COOKIE,
  DESKTOP_EMAIL_CALLBACK_TIMEOUT_MS,
  DESKTOP_OAUTH_CALLBACK_TIMEOUT_MS,
  parseDesktopSignInMethod,
  providerForSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import { parseDesktopAuthorizeParams } from "@repo/app/onboarding/lib/desktop-authorize-params";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isDesktopAuthorizeRunPathname } from "./desktop-org-return";
import { SIGN_IN_PATHNAME } from "./github-connect-redirect";

const DESKTOP_AUTHORIZE_RUN_COOKIE_VERSION = 1;

const desktopAuthorizeRunSchema = z
  .object({
    v: z.literal(DESKTOP_AUTHORIZE_RUN_COOKIE_VERSION),
    query: z.string(),
    state: z.string(),
    issuedAt: z.number().int().refine(Number.isSafeInteger),
    userId: z.string().min(1).optional(),
    consumed: z.literal(true).optional(),
  })
  .strict();

export type DesktopAuthorizeRun = z.infer<typeof desktopAuthorizeRunSchema>;

export type DesktopAuthorizeRunCookieUpdate =
  | { kind: "set"; value: string; maxAgeSeconds: number }
  | { kind: "clear" };

export type DesktopAuthorizeRunResolution = {
  run: DesktopAuthorizeRun | null;
  update: DesktopAuthorizeRunCookieUpdate | null;
};

export type DesktopAuthorizeRunAuthState = {
  userId: string | null;
  orgSlug?: string | null;
};

type SearchParamValue = string | string[] | undefined;

export function desktopAuthorizeRunMaxAgeMs(query: string): number {
  const method = parseDesktopSignInMethod(
    new URLSearchParams(query).get(DESKTOP_AUTHORIZE_QUERY_PARAMS.provider)
  );
  return method && providerForSignInMethod(method)
    ? DESKTOP_OAUTH_CALLBACK_TIMEOUT_MS
    : DESKTOP_EMAIL_CALLBACK_TIMEOUT_MS;
}

export function createDesktopAuthorizeRun(
  query: string,
  now: number
): DesktopAuthorizeRun | null {
  const state = parseRunQueryState(query);
  if (state === null) {
    return null;
  }
  const run: DesktopAuthorizeRun = {
    v: DESKTOP_AUTHORIZE_RUN_COOKIE_VERSION,
    query,
    state,
    issuedAt: now,
  };
  return encodeDesktopAuthorizeRunCookie(run) === null ? null : run;
}

export function encodeDesktopAuthorizeRunCookie(
  run: DesktopAuthorizeRun
): string | null {
  try {
    return toBase64Url(JSON.stringify(run));
  } catch {
    return null;
  }
}

export function parseDesktopAuthorizeRunCookie(
  value: string | undefined,
  now: number
): DesktopAuthorizeRun | null {
  if (!value) {
    return null;
  }
  const json = fromBase64Url(value);
  if (json === null) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = desktopAuthorizeRunSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const run = parsed.data;
  const age = now - run.issuedAt;
  if (age < 0 || age > desktopAuthorizeRunMaxAgeMs(run.query)) {
    return null;
  }
  if (parseRunQueryState(run.query) !== run.state) {
    return null;
  }
  return run;
}

export function nextDesktopAuthorizeRunCookie(
  existing: DesktopAuthorizeRun | null,
  query: string,
  now: number
): DesktopAuthorizeRun | null {
  const candidate = createDesktopAuthorizeRun(query, now);
  if (candidate === null) {
    return null;
  }
  if (existing !== null && existing.state === candidate.state) {
    return existing;
  }
  return candidate;
}

export function resolveDesktopAuthorizeRunCookie(
  request: NextRequest,
  now: number
): DesktopAuthorizeRunResolution {
  const rawCookie = request.cookies.get(DESKTOP_AUTHORIZE_RUN_COOKIE)?.value;
  const existing = parseDesktopAuthorizeRunCookie(rawCookie, now);

  if (
    isDesktopAuthorizeRunPageRequest(request) &&
    mayArmDesktopAuthorizeRun(request)
  ) {
    const next = nextDesktopAuthorizeRunCookie(
      existing,
      request.nextUrl.search,
      now
    );
    const value =
      next !== null && next !== existing
        ? encodeDesktopAuthorizeRunCookie(next)
        : null;
    if (next !== null && value !== null) {
      return {
        run: next,
        update: {
          kind: "set",
          value,
          maxAgeSeconds: Math.ceil(
            desktopAuthorizeRunMaxAgeMs(next.query) / 1000
          ),
        },
      };
    }
    if (next !== null) {
      return { run: next, update: null };
    }
  }

  if (rawCookie !== undefined && existing === null) {
    return { run: null, update: { kind: "clear" } };
  }
  return { run: existing, update: null };
}

export function applyDesktopAuthorizeRunCookieUpdate(
  response: NextResponse,
  update: DesktopAuthorizeRunCookieUpdate
): void {
  if (update.kind === "clear") {
    response.cookies.set(DESKTOP_AUTHORIZE_RUN_COOKIE, "", {
      maxAge: 0,
      path: "/",
    });
    return;
  }
  response.cookies.set(DESKTOP_AUTHORIZE_RUN_COOKIE, update.value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: update.maxAgeSeconds,
    path: "/",
  });
}

export function shouldBounceToDesktopAuthorizeRun(
  request: NextRequest,
  authState: DesktopAuthorizeRunAuthState,
  run: DesktopAuthorizeRun | null
): boolean {
  return (
    run !== null &&
    run.consumed !== true &&
    isDesktopAuthorizeRunBounceCandidate(request) &&
    Boolean(authState.userId && authState.orgSlug) &&
    run.userId === authState.userId
  );
}

export function isDesktopAuthorizeRunBounceCandidate(
  request: NextRequest
): boolean {
  return (
    request.method === "GET" &&
    !request.headers.has(NEXT_ROUTER_PREFETCH_HEADER) &&
    !isExemptFromDesktopAuthorizeRunBounce(request.nextUrl.pathname)
  );
}

export function isDesktopSignInAnalyticsReportRequest(
  request: NextRequest
): boolean {
  return (
    isDesktopAuthorizeRunBounceCandidate(request) &&
    request.headers.get(SEC_FETCH_DEST_HEADER) === SEC_FETCH_DEST_DOCUMENT
  );
}

export function buildDesktopAuthorizeRunUrl(
  run: DesktopAuthorizeRun,
  requestUrl: NextRequest["nextUrl"]
): URL {
  const url = requestUrl.clone();
  url.pathname = DESKTOP_AUTHORIZE_PATHNAME;
  url.search = run.query;
  return url;
}

export const DESKTOP_AUTHORIZE_RUN_BOUNCE_STATUS = 307;

const NEXT_ROUTER_PREFETCH_HEADER = "next-router-prefetch";

const DESKTOP_AUTHORIZE_RUN_EXEMPT_ROUTES: readonly string[] = [
  SIGN_IN_PATHNAME,
  "/sign-up",
  "/sso-callback",
  "/connect",
  ACCEPT_INVITATION_PATHNAME,
];

const DESKTOP_AUTHORIZE_RUN_EXEMPT_PREFIXES: readonly string[] = [
  "/api/",
  "/trpc/",
  "/_next/",
];

function isExemptFromDesktopAuthorizeRunBounce(pathname: string): boolean {
  return (
    isDesktopAuthorizeRunPathname(pathname) ||
    DESKTOP_AUTHORIZE_RUN_EXEMPT_PREFIXES.some((prefix) =>
      pathname.startsWith(prefix)
    ) ||
    DESKTOP_AUTHORIZE_RUN_EXEMPT_ROUTES.some(
      (route) => pathname === route || pathname.startsWith(`${route}/`)
    )
  );
}

function parseRunQueryState(query: string): string | null {
  const parsed = parseDesktopAuthorizeParams(
    searchParamsToRecord(new URLSearchParams(query))
  );
  return parsed.ok ? parsed.params.state : null;
}

function searchParamsToRecord(
  searchParams: URLSearchParams
): Record<string, SearchParamValue> {
  const record: Record<string, SearchParamValue> = Object.create(null);
  for (const key of new Set(searchParams.keys())) {
    const values = searchParams.getAll(key);
    record[key] = values.length === 1 ? values[0] : values;
  }
  return record;
}

export async function claimDesktopAuthorizeRun(
  resolved: DesktopAuthorizeRunResolution,
  request: NextRequest,
  resolveUserId: () => Promise<string | null>,
  now: number
): Promise<DesktopAuthorizeRunResolution> {
  const { run } = resolved;
  if (run === null || run.consumed === true) {
    return resolved;
  }
  if (isPostHogIngestPath(request.nextUrl.pathname)) {
    return resolved;
  }
  if (
    !(
      isDesktopAuthorizeRunPageRequest(request) ||
      isDesktopAuthorizeRunBounceCandidate(request)
    )
  ) {
    return resolved;
  }
  const userId = await resolveUserId();
  if (!userId || run.userId === userId) {
    return resolved;
  }
  if (run.userId !== undefined) {
    return { run: null, update: resolved.update };
  }
  const claimed: DesktopAuthorizeRun = { ...run, userId };
  const value = encodeDesktopAuthorizeRunCookie(claimed);
  if (value === null) {
    return { run: null, update: resolved.update };
  }
  return {
    run: claimed,
    update: {
      kind: "set",
      value,
      maxAgeSeconds: desktopAuthorizeRunRemainingMaxAgeSeconds(claimed, now),
    },
  };
}

function isDesktopAuthorizeRunPageRequest(request: NextRequest): boolean {
  return (
    request.method === "GET" &&
    isDesktopAuthorizeRunPathname(request.nextUrl.pathname)
  );
}

export function consumeDesktopAuthorizeRunCookie(
  request: NextRequest,
  now: number
): DesktopAuthorizeRunCookieUpdate {
  const run = parseDesktopAuthorizeRunCookie(
    request.cookies.get(DESKTOP_AUTHORIZE_RUN_COOKIE)?.value,
    now
  );
  const value =
    run === null
      ? null
      : encodeDesktopAuthorizeRunCookie({ ...run, consumed: true });
  if (run === null || value === null) {
    return { kind: "clear" };
  }
  return {
    kind: "set",
    value,
    maxAgeSeconds: desktopAuthorizeRunRemainingMaxAgeSeconds(run, now),
  };
}

function desktopAuthorizeRunRemainingMaxAgeSeconds(
  run: DesktopAuthorizeRun,
  now: number
): number {
  return Math.max(
    1,
    Math.ceil(
      (desktopAuthorizeRunMaxAgeMs(run.query) - (now - run.issuedAt)) / 1000
    )
  );
}

function mayArmDesktopAuthorizeRun(request: NextRequest): boolean {
  const site = request.headers.get(SEC_FETCH_SITE_HEADER);
  return site === null || DESKTOP_AUTHORIZE_RUN_ARMING_FETCH_SITES.has(site);
}

const SEC_FETCH_SITE_HEADER = "sec-fetch-site";

const DESKTOP_AUTHORIZE_RUN_ARMING_FETCH_SITES: ReadonlySet<string> = new Set([
  "none",
  "same-origin",
]);

const SEC_FETCH_DEST_HEADER = "sec-fetch-dest";
const SEC_FETCH_DEST_DOCUMENT = "document";
