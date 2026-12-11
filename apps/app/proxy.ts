import { analyticsMiddleware } from "@repo/analytics/proxy";
import { PUBLIC_STORYBOOK_FRAME_ORIGINS } from "@repo/api/src/types/storybook-origins";
import { authMiddleware } from "@repo/auth/proxy";
import type { ClerkMiddlewareAuth } from "@repo/auth/server";
import { noseconeOptions, securityMiddleware } from "@repo/security/proxy";
import { getPossibleGatewayHostnames } from "@repo/shared-platform/gateway-probe";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { env } from "./env";
import {
  RedirectStatus,
  requiresOrgSlugResolution,
  resolveRedirect,
  resolveRedirectSearchParams,
  shouldRewriteLegacyIssueUnfurl,
} from "./lib/app-route-redirects";
import {
  AUTH_BOUNCE_COOKIE,
  AUTH_BOUNCE_COOKIE_MAX_AGE_SECONDS,
  AuthBounceAction,
  type AuthBounceDecision,
  buildAuthBounceBreakUrl,
  buildStaleSessionCookieDeletions,
  isAuthBounceCandidate,
  resolveAuthBounce,
  serializeCookieDeletion,
} from "./lib/auth-bounce-guard";
import {
  buildConnectSrc,
  buildScriptSources,
  enforcesContentSecurityPolicy,
  narrowPolicy,
  shouldEnableContentSecurityPolicy,
} from "./lib/content-security-policy";
import {
  applyDesktopAuthorizeRunCookieUpdate,
  buildDesktopAuthorizeRunUrl,
  claimDesktopAuthorizeRun,
  DESKTOP_AUTHORIZE_RUN_BOUNCE_STATUS,
  type DesktopAuthorizeRun,
  isDesktopAuthorizeRunBounceCandidate,
  isDesktopSignInAnalyticsReportRequest,
  resolveDesktopAuthorizeRunCookie,
  shouldBounceToDesktopAuthorizeRun,
} from "./lib/desktop-authorize-run";
import { scheduleDesktopSignInAnalyticsReport } from "./lib/desktop-sign-in-analytics";
import { appEnvironment } from "./lib/environment";
import {
  buildGitHubConnectRedirectUrl,
  shouldDeepLinkGitHubConnect,
} from "./lib/github-connect-redirect";
import { buildInvitationTicketRedirectUrl } from "./lib/invitation-ticket-redirect";
import { isRootLayoutFailureValidationRequest } from "./lib/root-layout-failure-validation";
import { withoutSettingsSelfInterception } from "./lib/settings-self-interception";

const ELECTRON_HOSTNAMES = getPossibleGatewayHostnames().map(
  ({ hostname }) => hostname
);

export default authMiddleware(
  async (auth, request) => {
    const bounce = await authBounce(auth, request);
    if (bounce?.action === AuthBounceAction.Break) {
      const breakResponse = breakAuthBounce(request, bounce);
      applySecurityHeaders(breakResponse, await securityHeaders());
      return breakResponse;
    }

    const now = Date.now();
    const desktopRun = await claimDesktopAuthorizeRun(
      resolveDesktopAuthorizeRunCookie(request, now),
      request,
      async () => (await auth()).userId,
      now
    );
    if (isDesktopSignInAnalyticsReportRequest(request)) {
      scheduleDesktopSignInAnalyticsReport(desktopRun.run, auth);
    }
    const response = await handleRequest(auth, request, desktopRun.run);
    if (desktopRun.update) {
      applyDesktopAuthorizeRunCookieUpdate(response, desktopRun.update);
    }
    stampAuthBounce(request, response, bounce);
    return response;
  },

  (request) => ({
    contentSecurityPolicy: servesContentSecurityPolicy(request)
      ? {
          strict: true,

          reportOnly: !(
            isRootLayoutFailureValidation(request) ||
            enforcesContentSecurityPolicy(
              env.NEXT_PUBLIC_API_URL!,
              appEnvironment,
              request.headers.get("host")?.split(":")[0] ?? ""
            )
          ),
          directives: {
            "base-uri": ["none"],
            "connect-src": buildConnectSrc({
              apiUrl: env.NEXT_PUBLIC_API_URL!,
              environment: appEnvironment,
              gaMeasurementId: env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
              electronHostnames: ELECTRON_HOSTNAMES,

              extraSources: env.CSP_EXTRA_CONNECT_SRC ?? [],
              realtimeUrl: env.REALTIME_PUBLIC_URL,
              docSyncUrl: env.DOC_SYNC_PUBLIC_URL,
            }),

            "frame-src": [...PUBLIC_STORYBOOK_FRAME_ORIGINS],
            "img-src": [
              "self",
              "https://img.clerk.com",
              "data:",

              "https://avatars.githubusercontent.com",

              "https://img.shields.io",

              ...(env.CSP_EXTRA_IMG_SRC ?? []),
            ],
          },
          reportTo: env.CSP_REPORT_URI,
        }
      : undefined,
  }),
  (policy) =>
    narrowPolicy(
      policy,
      buildScriptSources({
        clerkPublishableKey: env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
        gaMeasurementId: env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
      })
    )
);

export const config = {
  matcher: [
    "/((?!_next|health$|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",

    "/(api|trpc)(.*)",

    "/ingest/:path*",
  ],
};

async function routeRedirect(
  auth: ClerkMiddlewareAuth,
  request: NextRequest,
  desktopRun: DesktopAuthorizeRun | null
): Promise<NextResponse | null> {
  const pathname = request.nextUrl.pathname;

  if (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/trpc/") ||
    pathname.startsWith("/_next/")
  ) {
    return null;
  }

  let authStatePromise: ReturnType<ClerkMiddlewareAuth> | undefined;
  const resolveAuth = () => {
    authStatePromise ??= auth();
    return authStatePromise;
  };

  // ISS-15033: ahead of the desktop-run bounce and the signed-in landing, either
  // of which would drop the ticket.
  const invitationUrl = buildInvitationTicketRedirectUrl(request.nextUrl);
  if (invitationUrl) {
    return NextResponse.redirect(invitationUrl, RedirectStatus.Temporary);
  }

  const bounce = await bounceToDesktopAuthorizeRun(
    request,
    desktopRun,
    resolveAuth
  );
  if (bounce) {
    return bounce;
  }

  const needsOrgSlug = requiresOrgSlugResolution(pathname);
  const needsConnectDeepLink = shouldDeepLinkGitHubConnect(pathname);

  let orgSlug: string | null = null;
  if (needsOrgSlug || needsConnectDeepLink) {
    const authState = await resolveAuth();
    orgSlug = needsOrgSlug ? (authState.orgSlug ?? null) : null;

    if (needsConnectDeepLink && !authState.userId) {
      return NextResponse.redirect(
        buildGitHubConnectRedirectUrl(request.nextUrl),
        RedirectStatus.Temporary
      );
    }
  }

  if (
    shouldRewriteLegacyIssueUnfurl(
      pathname,
      orgSlug,
      request.headers.get("user-agent")
    )
  ) {
    const url = request.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = "";
    url.searchParams.set("redirect_url", request.nextUrl.toString());
    return NextResponse.rewrite(url);
  }

  const redirect = resolveRedirect(
    pathname,
    orgSlug,
    request.nextUrl.searchParams
  );
  if (!redirect) {
    return null;
  }

  const url = request.nextUrl.clone();
  url.pathname = redirect.pathname;

  const redirectSearchParams = resolveRedirectSearchParams(pathname, orgSlug);
  if (redirectSearchParams) {
    for (const key of redirectSearchParams.remove) {
      url.searchParams.delete(key);
    }
    for (const [key, value] of Object.entries(redirectSearchParams.set)) {
      url.searchParams.set(key, value);
    }
  }

  return NextResponse.redirect(url, redirect.status);
}

const securityHeaders = securityMiddleware(noseconeOptions);

async function handleRequest(
  auth: ClerkMiddlewareAuth,
  request: NextRequest,
  desktopRun: DesktopAuthorizeRun | null
): Promise<NextResponse> {
  const securityHeadersResponse = await securityHeaders();

  const redirectResponse = await routeRedirect(auth, request, desktopRun);
  if (redirectResponse) {
    applySecurityHeaders(redirectResponse, securityHeadersResponse);
    return redirectResponse;
  }

  const requestHeaders = withoutSettingsSelfInterception(
    request.nextUrl.pathname,
    request.headers
  );
  const response = requestHeaders
    ? NextResponse.next({ request: { headers: requestHeaders } })
    : NextResponse.next();
  const analyticsResponse = await analyticsMiddleware(response)(request);
  applySecurityHeaders(analyticsResponse, securityHeadersResponse);
  return analyticsResponse;
}

function applySecurityHeaders(
  target: NextResponse,
  securityHeadersResponse: Response
): void {
  securityHeadersResponse.headers.forEach((value, key) => {
    if (key.startsWith("x-middleware-")) {
      return;
    }

    target.headers.set(key, value);
  });
}

async function authBounce(
  auth: ClerkMiddlewareAuth,
  request: NextRequest
): Promise<AuthBounceDecision | null> {
  const { pathname, searchParams } = request.nextUrl;
  if (!isAuthBounceCandidate(pathname, searchParams)) {
    return null;
  }

  const authState = await auth();
  return resolveAuthBounce({
    bounceCookieValue: request.cookies.get(AUTH_BOUNCE_COOKIE)?.value,
    cookies: request.cookies
      .getAll()
      .map(({ name, value }) => ({ name, value })),
    isSignedIn: Boolean(authState.userId),
    pathname,
    searchParams,
  });
}

function breakAuthBounce(
  request: NextRequest,
  decision: Extract<
    AuthBounceDecision,
    { action: typeof AuthBounceAction.Break }
  >
): NextResponse {
  const response = NextResponse.redirect(
    buildAuthBounceBreakUrl(request.nextUrl),
    RedirectStatus.Temporary
  );

  const deletions = buildStaleSessionCookieDeletions(
    decision.staleSessionCookieNames,
    request.headers.get("host") ?? ""
  );
  for (const deletion of deletions) {
    response.headers.append("set-cookie", serializeCookieDeletion(deletion));
  }

  return response;
}

function stampAuthBounce(
  request: NextRequest,
  response: NextResponse,
  decision: AuthBounceDecision | null
): void {
  if (decision?.action !== AuthBounceAction.Count) {
    return;
  }
  response.cookies.set({
    httpOnly: true,
    maxAge: AUTH_BOUNCE_COOKIE_MAX_AGE_SECONDS,
    name: AUTH_BOUNCE_COOKIE,
    path: "/",
    sameSite: "lax",

    secure: request.nextUrl.protocol === "https:",
    value: String(decision.count),
  });
}

async function bounceToDesktopAuthorizeRun(
  request: NextRequest,
  desktopRun: DesktopAuthorizeRun | null,
  resolveAuth: () => ReturnType<ClerkMiddlewareAuth>
): Promise<NextResponse | null> {
  if (!(desktopRun && isDesktopAuthorizeRunBounceCandidate(request))) {
    return null;
  }
  const authState = await resolveAuth();
  if (!shouldBounceToDesktopAuthorizeRun(request, authState, desktopRun)) {
    return null;
  }
  return NextResponse.redirect(
    buildDesktopAuthorizeRunUrl(desktopRun, request.nextUrl),
    DESKTOP_AUTHORIZE_RUN_BOUNCE_STATUS
  );
}

function servesContentSecurityPolicy(request: NextRequest): boolean {
  return (
    shouldEnableContentSecurityPolicy(env.CSP_ENABLED, env.VERCEL_ENV) ||
    isRootLayoutFailureValidation(request)
  );
}

function isRootLayoutFailureValidation(request: NextRequest): boolean {
  return isRootLayoutFailureValidationRequest(
    env.ERROR_BOUNDARY_VALIDATION_ROUTE_ENABLED,
    request.headers
  );
}
