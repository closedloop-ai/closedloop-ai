import { DESKTOP_AUTHORIZE_RUN_COOKIE } from "@repo/api/src/types/desktop-authorize-url";
import { buildLoopbackCancelUrl } from "@repo/app/onboarding/lib/desktop-authorize-redirect";
import { type NextRequest, NextResponse } from "next/server";
import {
  applyDesktopAuthorizeRunCookieUpdate,
  consumeDesktopAuthorizeRunCookie,
} from "@/lib/desktop-authorize-run";
import { desktopBootstrapBrowserRunFromCookie } from "@/lib/desktop-bootstrap-run";
import { SIGN_IN_PATHNAME } from "@/lib/github-connect-redirect";

export function GET(request: NextRequest): NextResponse {
  if (!isDocumentNavigation(request)) {
    return new NextResponse(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const site = request.headers.get("sec-fetch-site");
  if (
    site &&
    site !== "same-origin" &&
    site !== "same-site" &&
    site !== "none"
  ) {
    return new NextResponse(null, { status: 403 });
  }
  const expectedState = request.nextUrl.searchParams.get("state");
  if (expectedState === "") {
    return new NextResponse(null, { status: 400 });
  }
  return cancelPendingRun(request, expectedState);
}

function isDocumentNavigation(request: NextRequest): boolean {
  const destination = request.headers.get("sec-fetch-dest");
  return (
    !(
      request.headers.has("rsc") || request.headers.has("next-router-prefetch")
    ) &&
    request.headers.get("purpose") !== "prefetch" &&
    (destination === null || destination === "document")
  );
}

function cancelPendingRun(
  request: NextRequest,
  expectedState: string | null
): NextResponse {
  const now = Date.now();
  const run = desktopBootstrapBrowserRunFromCookie(
    request.cookies.get(DESKTOP_AUTHORIZE_RUN_COOKIE)?.value,
    now
  );
  const fallback =
    request.nextUrl.searchParams.get("returnTo") === SIGN_IN_PATHNAME
      ? SIGN_IN_PATHNAME
      : "/";
  const shouldCancel =
    run !== null && (expectedState === null || run.state === expectedState);
  const response = NextResponse.redirect(
    shouldCancel
      ? buildLoopbackCancelUrl(run.redirectUri, run.state)
      : new URL(fallback, request.url),
    303
  );
  response.headers.set("Cache-Control", "no-store");
  if (shouldCancel) {
    applyDesktopAuthorizeRunCookieUpdate(
      response,
      consumeDesktopAuthorizeRunCookie(request, now)
    );
  }
  return response;
}
