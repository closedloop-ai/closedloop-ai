import "server-only";
import { postHogMiddleware } from "@posthog/next";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { keys } from "./keys";
import { isPostHogIngestPath, rewriteToPostHog } from "./posthog-ingest-proxy";

const { NEXT_PUBLIC_POSTHOG_KEY } = keys();

export function analyticsMiddleware(
  response?: NextResponse
): ReturnType<typeof postHogMiddleware> {
  const seedIdentityCookie = NEXT_PUBLIC_POSTHOG_KEY
    ? postHogMiddleware({ response })
    : () => Promise.resolve(response ?? NextResponse.next());
  return (request: NextRequest) =>
    isPostHogIngestPath(request.nextUrl.pathname)
      ? Promise.resolve(rewriteToPostHog(request))
      : seedIdentityCookie(request);
}
