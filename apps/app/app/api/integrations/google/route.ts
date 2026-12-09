import { auth } from "@repo/auth/server";
import { generatePKCE } from "@repo/lib/security/pkce";
import { log } from "@repo/observability/log";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { env } from "@/env";
import {
  buildGoogleAuthUrl,
  GOOGLE_OAUTH_ERRORS,
  GOOGLE_STATE_COOKIE,
  GOOGLE_VERIFIER_COOKIE,
  getGoogleCallbackUrl,
} from "./google-utils";

export async function GET(): Promise<NextResponse> {
  try {
    const { userId, orgId } = await auth();

    if (!(userId && orgId)) {
      log.warn("[google/oauth] Not authenticated");
      return NextResponse.redirect(
        `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.NOT_AUTHENTICATED)}`
      );
    }

    if (!env.GOOGLE_CLIENT_ID) {
      log.warn("[google/oauth] Google not configured");
      return NextResponse.redirect(
        `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.NOT_CONFIGURED)}`
      );
    }

    const state = crypto.randomUUID();
    const pkce = await generatePKCE();

    const callbackUrl = getGoogleCallbackUrl();

    const cookieStore = await cookies();
    const isProduction = process.env.NODE_ENV === "production";
    const cookieOptions = {
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax" as const,
      maxAge: 60 * 10,
      path: "/",
    };

    cookieStore.set(GOOGLE_STATE_COOKIE, state, cookieOptions);
    cookieStore.set(GOOGLE_VERIFIER_COOKIE, pkce.codeVerifier, cookieOptions);

    const googleUrl = buildGoogleAuthUrl(
      state,
      pkce.codeChallenge,
      callbackUrl,
      env.GOOGLE_CLIENT_ID
    );

    log.info("[google/oauth] Redirecting to Google OAuth", {
      userId,
      orgId,
    });

    return NextResponse.redirect(googleUrl);
  } catch (error) {
    log.error("[google/oauth] Failed to initiate OAuth", { error });
    return NextResponse.redirect(
      `${env.NEXT_PUBLIC_APP_URL}/settings?tab=integrations&google=error&message=${encodeURIComponent(GOOGLE_OAUTH_ERRORS.OAUTH_FAILED)}`
    );
  }
}
