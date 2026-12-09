import { POSTHOG_TRACING_HEADERS } from "@repo/analytics/posthog-tracing-headers";
import { ARTIFACT_LINK_CONTINUATION_HEADERS } from "@repo/api/src/types/artifact";
import { DOCUMENT_LIST_CONTINUATION_HEADERS } from "@repo/api/src/types/document";
import {
  FEATURE_FLAG_OVERRIDES_HEADER,
  FEATURE_FLAGS_CHECKED_HEADER,
} from "@repo/api/src/types/feature-flag-overrides";
import {
  DEPLOYMENT_ID_HEADER,
  ORG_IDENTITY_HEADER,
} from "@repo/api/src/types/headers";
import { isTrustedOrigin } from "@/lib/trusted-origins";

const ALLOWED_REQUEST_HEADERS = [
  "Content-Type",
  "Authorization",
  "X-Requested-With",
  ORG_IDENTITY_HEADER,
  DEPLOYMENT_ID_HEADER,
  "traceparent",
  "tracestate",
  ...Object.values(POSTHOG_TRACING_HEADERS),
  FEATURE_FLAG_OVERRIDES_HEADER,
] as const;

const EXPOSED_RESPONSE_HEADERS = [
  DOCUMENT_LIST_CONTINUATION_HEADERS.Total,
  DOCUMENT_LIST_CONTINUATION_HEADERS.HasMore,
  DOCUMENT_LIST_CONTINUATION_HEADERS.NextOffset,
  ARTIFACT_LINK_CONTINUATION_HEADERS.HasMore,
  ARTIFACT_LINK_CONTINUATION_HEADERS.NextCursor,
  ARTIFACT_LINK_CONTINUATION_HEADERS.SnapshotId,
  FEATURE_FLAGS_CHECKED_HEADER,
] as const;

export function getCorsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": ALLOWED_REQUEST_HEADERS.join(", "),
    "Access-Control-Expose-Headers": EXPOSED_RESPONSE_HEADERS.join(", "),
    "Access-Control-Max-Age": "86400",
  };

  if (origin && isTrustedOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Timing-Allow-Origin"] = origin;
    headers.Vary = "Origin";
  }

  return headers;
}

export function addCorsHeaders(response: Response, origin: string | null) {
  const corsHeaders = getCorsHeaders(origin);
  for (const [key, value] of Object.entries(corsHeaders)) {
    response.headers.set(key, value);
  }
  return response;
}
