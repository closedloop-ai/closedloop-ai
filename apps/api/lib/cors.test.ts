import { ARTIFACT_LINK_CONTINUATION_HEADERS } from "@repo/api/src/types/artifact";
import { DOCUMENT_LIST_CONTINUATION_HEADERS } from "@repo/api/src/types/document";
import {
  DEPLOYMENT_ID_HEADER,
  ORG_IDENTITY_HEADER,
} from "@repo/api/src/types/headers";
import { describe, expect, it } from "vitest";
import { addCorsHeaders, getCorsHeaders } from "./cors";

function allowedRequestHeaders(origin: string | null): string[] {
  return getCorsHeaders(origin)
    ["Access-Control-Allow-Headers"].split(",")
    .map((h) => h.trim().toLowerCase());
}

describe("getCorsHeaders", () => {
  it("advertises every custom request header the browser app sends cross-origin", () => {
    const allowed = allowedRequestHeaders(null);
    expect(allowed).toContain(ORG_IDENTITY_HEADER.toLowerCase());
    expect(allowed).toContain(DEPLOYMENT_ID_HEADER.toLowerCase());
    expect(allowed).toContain("authorization");
    expect(allowed).toContain("content-type");
  });

  it("exposes the document-list continuation response headers", () => {
    const exposed = getCorsHeaders(null)
      ["Access-Control-Expose-Headers"].split(",")
      .map((header) => header.trim().toLowerCase());

    expect(exposed).toContain(DOCUMENT_LIST_CONTINUATION_HEADERS.Total);
    expect(exposed).toContain(DOCUMENT_LIST_CONTINUATION_HEADERS.HasMore);
    expect(exposed).toContain(DOCUMENT_LIST_CONTINUATION_HEADERS.NextOffset);
  });

  it("exposes the artifact-link continuation response headers", () => {
    const exposed = getCorsHeaders(null)
      ["Access-Control-Expose-Headers"].split(",")
      .map((header) => header.trim().toLowerCase());

    expect(exposed).toContain(ARTIFACT_LINK_CONTINUATION_HEADERS.HasMore);
    expect(exposed).toContain(ARTIFACT_LINK_CONTINUATION_HEADERS.NextCursor);
  });

  it("omits origin-specific headers when there is no origin", () => {
    const headers = getCorsHeaders(null);
    expect(headers["Access-Control-Allow-Origin"]).toBeUndefined();
    expect(headers["Access-Control-Allow-Credentials"]).toBeUndefined();
  });

  it("advertises the W3C trace-context request headers", () => {
    const allowed = allowedRequestHeaders(null);
    expect(allowed).toContain("traceparent");
    expect(allowed).toContain("tracestate");
  });

  it("advertises the PostHog session request headers", () => {
    const allowed = allowedRequestHeaders(null);
    expect(allowed).toContain("x-posthog-session-id");
    expect(allowed).toContain("x-posthog-window-id");
    expect(allowed).toContain("x-posthog-distinct-id");
  });

  it("grants Timing-Allow-Origin to a trusted origin so RUM sees resource timing", () => {
    const trustedOrigin = "http://localhost:3000";
    const headers = getCorsHeaders(trustedOrigin);
    expect(headers["Timing-Allow-Origin"]).toBe(trustedOrigin);
  });

  it("withholds Timing-Allow-Origin from an untrusted origin", () => {
    const headers = getCorsHeaders("https://evil.example.com");
    expect(headers["Timing-Allow-Origin"]).toBeUndefined();
    expect(headers["Access-Control-Allow-Origin"]).toBeUndefined();
  });
});

describe("addCorsHeaders", () => {
  it("copies the CORS headers onto the response", () => {
    const response = new Response(null);
    addCorsHeaders(response, null);
    expect(
      response.headers.get("Access-Control-Allow-Headers")?.toLowerCase()
    ).toContain(DEPLOYMENT_ID_HEADER.toLowerCase());
    expect(response.headers.get("Access-Control-Allow-Methods")).toContain(
      "OPTIONS"
    );
  });
});
