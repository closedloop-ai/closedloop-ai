// @vitest-environment node

import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import {
  isPostHogIngestPath,
  POSTHOG_INGEST_PATH,
  rewriteToPostHog,
} from "./posthog-ingest-proxy";

const ORIGIN = "https://app.example.test";

function rewrite(path: string, headers?: HeadersInit): Response {
  return rewriteToPostHog(new NextRequest(`${ORIGIN}${path}`, { headers }));
}

function destination(path: string): string | null {
  return rewrite(path).headers.get("x-middleware-rewrite");
}

describe("isPostHogIngestPath", () => {
  it.each([
    "/e/",
    "/i/v0/e/",
    "/flags/",
    "/decide/",
    "/s/",
    "/r/",
    "/batch/",
    "/array/phc_x/config",
  ])("forwards %s", (path) => {
    expect(isPostHogIngestPath(`${POSTHOG_INGEST_PATH}${path}`)).toBe(true);
  });

  it.each([
    `${POSTHOG_INGEST_PATH}ion/e/`,
    `/acme${POSTHOG_INGEST_PATH}/e/`,
    "/",
  ])("leaves %s to the app", (pathname) => {
    expect(isPostHogIngestPath(pathname)).toBe(false);
  });

  it.each(["phc_ours", "phc_foreign"])(
    "does not forward the remote-config script for %s",
    (token) => {
      expect(
        isPostHogIngestPath(`${POSTHOG_INGEST_PATH}/array/${token}/config.js`)
      ).toBe(false);
      expect(
        isPostHogIngestPath(`${POSTHOG_INGEST_PATH}/array/${token}/config`)
      ).toBe(true);
    }
  );

  it.each([
    POSTHOG_INGEST_PATH,
    `${POSTHOG_INGEST_PATH}/static`,
    `${POSTHOG_INGEST_PATH}/static/array.js`,
    `${POSTHOG_INGEST_PATH}/statics`,
    `${POSTHOG_INGEST_PATH}/%73tatic/array.js`,
    `${POSTHOG_INGEST_PATH}//static/recorder.js`,
    `${POSTHOG_INGEST_PATH}/%E0%A4%A`,
    `${POSTHOG_INGEST_PATH}/e/..%2fstatic/array.js`,
    `${POSTHOG_INGEST_PATH}/e/..%2Fstatic/array.js`,
    `${POSTHOG_INGEST_PATH}/e/%2e%2e/static/array.js`,
    `${POSTHOG_INGEST_PATH}/array/..%2fstatic%2farray.js/config`,
    `${POSTHOG_INGEST_PATH}/array/%2e%2e/config`,
    `${POSTHOG_INGEST_PATH}/api/surveys/`,
  ])("does not forward %s", (pathname) => {
    expect(isPostHogIngestPath(pathname)).toBe(false);
  });
});

describe("rewriteToPostHog", () => {
  it.each([
    ["/ingest/e/?ip=1&ver=2", "https://us.i.posthog.com/e/?ip=1&ver=2"],
    ["/ingest/decide", "https://us.i.posthog.com/decide"],
    ["/ingest/flags/?v=2", "https://us.i.posthog.com/flags/?v=2"],
    [
      "/ingest/array/phc_x/config",
      "https://us.i.posthog.com/array/phc_x/config",
    ],
  ])("sends %s to %s", (path, expected) => {
    expect(destination(path)).toBe(expected);
  });

  it("cannot be steered off PostHog's host by the path", () => {
    const target = new URL(destination("/ingest//example.test/e") ?? "");

    expect(target.origin).toBe("https://us.i.posthog.com");
  });

  it("forwards every request header except the whole cookie header", () => {
    const response = rewrite("/ingest/e/", {
      cookie: "__session=token; ph_phc_test_posthog=identity",
      "user-agent": "probe",
    });

    const forwarded = response.headers
      .get("x-middleware-override-headers")
      ?.split(",");
    expect(forwarded).toContain("user-agent");
    expect(forwarded).not.toContain("cookie");
    expect(response.headers.get("x-middleware-request-user-agent")).toBe(
      "probe"
    );
    expect(response.headers.get("x-middleware-request-cookie")).toBeNull();
  });
});
