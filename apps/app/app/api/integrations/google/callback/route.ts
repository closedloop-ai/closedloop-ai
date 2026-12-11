import { timingSafeEqual } from "node:crypto";
import { auth } from "@repo/auth/server";
import { log } from "@repo/observability/log";
import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { env } from "@/env";
import { resolveApiOrigin } from "@/lib/api-origin";
import {
  GOOGLE_OAUTH_ERRORS,
  GOOGLE_STATE_COOKIE,
  GOOGLE_VERIFIER_COOKIE,
  getGoogleCallbackUrl,
} from "../google-utils";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { userId, orgId, getToken } = await auth();

    if (!(userId && orgId)) {
      log.warn("[google/callback] Not authenticated");
      return NextResponse.redirect(
        `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.NOT_AUTHENTICATED)}`
      );
    }

    const { searchParams } = new URL(request.url);

    const error = searchParams.get("error");
    if (error) {
      const errorDescription = searchParams.get("error_description");
      log.warn("[google/callback] OAuth error from Google", {
        error,
        errorDescription,
      });
      return NextResponse.redirect(
        `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.OAUTH_FAILED)}`
      );
    }

    const code = searchParams.get("code");
    const state = searchParams.get("state");

    if (!(code && state)) {
      log.warn("[google/callback] Missing code or state");
      return NextResponse.redirect(
        `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.MISSING_PARAMS)}`
      );
    }

    const cookieStore = await cookies();
    const storedState = cookieStore.get(GOOGLE_STATE_COOKIE)?.value;
    const codeVerifier = cookieStore.get(GOOGLE_VERIFIER_COOKIE)?.value;

    if (!storedState) {
      log.warn("[google/callback] Missing stored state");
      return NextResponse.redirect(
        `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.INVALID_STATE)}`
      );
    }

    const storedStateBuffer = Buffer.from(storedState, "utf8");
    const stateBuffer = Buffer.from(state, "utf8");
    const maxLength = Math.max(storedStateBuffer.length, stateBuffer.length);

    const paddedStored = Buffer.alloc(maxLength);
    const paddedState = Buffer.alloc(maxLength);
    storedStateBuffer.copy(paddedStored);
    stateBuffer.copy(paddedState);

    const lengthsMatch = storedStateBuffer.length === stateBuffer.length;
    const contentsMatch = timingSafeEqual(paddedStored, paddedState);

    if (!(lengthsMatch && contentsMatch)) {
      log.warn("[google/callback] State mismatch");
      return NextResponse.redirect(
        `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.INVALID_STATE)}`
      );
    }

    if (!codeVerifier) {
      log.warn("[google/callback] Missing PKCE verifier");
      return NextResponse.redirect(
        `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.MISSING_PARAMS)}`
      );
    }

    const redirectUri = getGoogleCallbackUrl();
    const clerkToken = await getToken();
    const apiResponse = await fetch(
      `${resolveApiOrigin(request)}/integrations/google/connect`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${clerkToken}`,
        },
        body: JSON.stringify({
          code,
          codeVerifier,
          redirectUri,
        }),
      }
    );

    if (!apiResponse.ok) {
      const errorBody = await apiResponse.text();
      log.error("[google/callback] Failed to connect Google", {
        status: apiResponse.status,
        error:
          apiResponse.status >= 500
            ? "Internal server error"
            : errorBody.slice(0, 200),
      });
      return NextResponse.redirect(
        `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.TOKEN_EXCHANGE_FAILED)}`
      );
    }

    log.info("[google/callback] Google connected successfully", {
      userId,
      orgId,
    });

    const response = NextResponse.redirect(
      `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=success`
    );
    response.cookies.delete(GOOGLE_STATE_COOKIE);
    response.cookies.delete(GOOGLE_VERIFIER_COOKIE);
    return response;
  } catch (error) {
    log.error("[google/callback] Failed to complete OAuth", { error });
    return NextResponse.redirect(
      `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.OAUTH_FAILED)}`
    );
  }
}
