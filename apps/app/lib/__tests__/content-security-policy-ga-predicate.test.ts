import { describe, expect, it, vi } from "vitest";
import { buildConnectSrc } from "../content-security-policy";

const PLACEHOLDER_GA_ID = "G-placeholder-GAID";
const VALID_GA_ID = "G-TEST123";
const GA_COLLECT_SOURCE = "https://www.google-analytics.com/";
const GA_MEASUREMENT_PROTOCOL_SOURCE = "https://www.google.com";
const PROD_API_URL = "https://api.closedloop.ai";

const gaPredicate = vi.hoisted(() => ({
  forced: undefined as boolean | undefined,
}));

vi.mock("@repo/analytics/keys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/analytics/keys")>();
  return {
    ...actual,
    isValidGaMeasurementId: (value: string | undefined) =>
      gaPredicate.forced ?? actual.isValidGaMeasurementId(value),
  };
});

function connectSrcFor(gaMeasurementId: string | undefined): string[] {
  return buildConnectSrc({
    apiUrl: PROD_API_URL,
    environment: "prod",
    gaMeasurementId,
    electronHostnames: [],
  });
}

describe("GA connect-src allowlisting (ISS-8950 Property 3)", () => {
  it("omits GA's hosts for a placeholder ID that GA would never mount under", () => {
    const sources = connectSrcFor(PLACEHOLDER_GA_ID);

    expect(sources).not.toContain(GA_COLLECT_SOURCE);
    expect(sources).not.toContain(GA_MEASUREMENT_PROTOCOL_SOURCE);
  });

  it("includes GA's hosts for an ID that GA does mount under", () => {
    const sources = connectSrcFor(VALID_GA_ID);

    expect(sources).toContain(GA_COLLECT_SOURCE);
    expect(sources).toContain(GA_MEASUREMENT_PROTOCOL_SOURCE);
  });
});

describe("the allowlist delegates to the mount predicate, not a copy of it", () => {
  it("closes the hosts when the shared predicate rejects an otherwise-valid ID", () => {
    gaPredicate.forced = false;
    try {
      expect(connectSrcFor(VALID_GA_ID)).not.toContain(GA_COLLECT_SOURCE);
    } finally {
      gaPredicate.forced = undefined;
    }
  });

  it("opens the hosts when the shared predicate accepts an otherwise-invalid ID", () => {
    gaPredicate.forced = true;
    try {
      expect(connectSrcFor(PLACEHOLDER_GA_ID)).toContain(GA_COLLECT_SOURCE);
    } finally {
      gaPredicate.forced = undefined;
    }
  });
});
