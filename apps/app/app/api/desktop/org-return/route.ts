import { withOrgSlug } from "@repo/app/documents/lib/document-navigation";
import { WEB_CANONICAL_LANDING_HREF } from "@repo/app/shared/lib/primary-nav-destinations";
import { auth } from "@repo/auth/server";
import { type NextRequest, NextResponse } from "next/server";
import { env } from "@/env";
import {
  DESKTOP_ORG_RETURN_PARAM,
  resolveDesktopAuthorizeReturnTarget,
} from "@/lib/desktop-org-return";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const target = resolveDesktopAuthorizeReturnTarget(
    request.nextUrl.searchParams.get(DESKTOP_ORG_RETURN_PARAM),
    env.NEXT_PUBLIC_APP_URL
  );

  return new NextResponse(null, {
    status: TEMPORARY_REDIRECT_STATUS,
    headers: { location: target ?? (await webLandingFallback()) },
  });
}

const TEMPORARY_REDIRECT_STATUS = 307;

async function webLandingFallback(): Promise<string> {
  const { orgSlug } = await auth();
  if (!orgSlug) {
    return "/";
  }
  return withOrgSlug(orgSlug, WEB_CANONICAL_LANDING_HREF) ?? "/";
}
