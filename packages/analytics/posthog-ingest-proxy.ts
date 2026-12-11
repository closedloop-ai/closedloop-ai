import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

export const POSTHOG_INGEST_PATH = "/ingest";

const POSTHOG_API_HOST = "https://us.i.posthog.com";
const POSTHOG_CLIENT_PATH =
  /^\/(?:e|i\/v0\/e|flags|decide|s|r|batch|array\/[\w-]+\/config)\/?$/;

export function isPostHogIngestPath(pathname: string): boolean {
  return (
    pathname.startsWith(POSTHOG_INGEST_PATH) &&
    POSTHOG_CLIENT_PATH.test(pathname.slice(POSTHOG_INGEST_PATH.length))
  );
}

export function rewriteToPostHog(request: NextRequest): NextResponse {
  const url = new URL(POSTHOG_API_HOST);
  url.pathname = request.nextUrl.pathname.slice(POSTHOG_INGEST_PATH.length);
  url.search = request.nextUrl.search;

  const headers = new Headers(request.headers);
  headers.delete("cookie");
  return NextResponse.rewrite(url, { request: { headers } });
}
