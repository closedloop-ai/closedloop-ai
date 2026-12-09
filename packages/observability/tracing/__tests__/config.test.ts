import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteEnvForTest } from "../../__tests__/test-helpers";
import { keys } from "../../keys";
import {
  resolveSampleRate,
  resolveTracingConfig,
  TracingDisabledReason,
} from "../config";

const ENDPOINT = "https://otlp.example.test/v1/traces";
const LOOPBACK_ENDPOINT = "http://localhost:4318/v1/traces";
const GENERIC_ENDPOINT = "https://otlp-gateway.example.test/otlp/v1/traces";
// `Basic <base64("123:token")>`, percent-encoded the way the OpenTelemetry
// headers format requires.
const GENERIC_HEADERS = "Authorization=Basic%20MTIzOnRva2Vu";
const GENERIC_AUTHORIZATION = "Basic MTIzOnRva2Vu";

afterEach(() => {
  vi.unstubAllEnvs();
});

function clearTracingEnv(): void {
  deleteEnvForTest(
    "DD_TRACING_DISABLED",
    "DD_TRACING_ENABLED",
    "DD_API_KEY",
    "DD_OTLP_TRACES_ENDPOINT",
    "DD_TRACE_SAMPLE_RATE",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    "OTEL_EXPORTER_OTLP_TRACES_HEADERS",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "VERCEL"
  );
}

function stubEnabledEnv(): void {
  clearTracingEnv();
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("DD_API_KEY", "dd-test-key");
  vi.stubEnv("DD_OTLP_TRACES_ENDPOINT", ENDPOINT);
}

describe("resolveTracingConfig — disabled precedence", () => {
  it("is disabled outside a deployed runtime even when fully configured", () => {
    clearTracingEnv();
    vi.stubEnv("DD_API_KEY", "dd-test-key");
    vi.stubEnv("DD_OTLP_TRACES_ENDPOINT", ENDPOINT);

    const config = resolveTracingConfig();

    expect(config).toEqual({
      enabled: false,
      reason: TracingDisabledReason.NotDeployed,
    });
  });

  it("honours the kill switch ahead of every other signal", () => {
    stubEnabledEnv();
    vi.stubEnv("DD_TRACING_DISABLED", "1");

    expect(resolveTracingConfig()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.ExplicitlyDisabled,
    });
  });

  it("reports a missing API key rather than exporting unauthenticated", () => {
    clearTracingEnv();
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("DD_OTLP_TRACES_ENDPOINT", ENDPOINT);

    expect(resolveTracingConfig()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.MissingApiKey,
    });
  });

  it("reports MissingApiKey, not MissingEndpoint, with no key and no endpoint", () => {
    clearTracingEnv();
    vi.stubEnv("VERCEL", "1");

    expect(resolveTracingConfig()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.MissingApiKey,
    });
  });

  it("stays off when no endpoint is configured instead of guessing one", () => {
    clearTracingEnv();
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("DD_API_KEY", "dd-test-key");

    expect(resolveTracingConfig()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.MissingEndpoint,
    });
  });
});

describe("resolveTracingConfig — enabled", () => {
  it("resolves the full config on a deployed runtime", () => {
    stubEnabledEnv();
    vi.stubEnv("DD_SERVICE", "cl-api");
    vi.stubEnv("DD_ENV", "prod");

    const config = resolveTracingConfig();

    expect(config.enabled).toBe(true);
    if (!config.enabled) {
      throw new Error("expected tracing to be enabled");
    }
    expect(config.endpoint).toBe(ENDPOINT);
    expect(config.service).toBe("cl-api");
    expect(config.env).toBe("prod");
  });

  it("needs no key when a loopback collector sidecar authenticates the export", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACING_ENABLED", "1");
    vi.stubEnv("DD_OTLP_TRACES_ENDPOINT", LOOPBACK_ENDPOINT);

    const config = resolveTracingConfig();

    expect(config).toMatchObject({
      enabled: true,
      endpoint: LOOPBACK_ENDPOINT,
    });
    // Equality, not a subset match: `{}` inside toMatchObject accepts any headers.
    expect(config).toHaveProperty("headers", {});
  });

  it("sends no key to a loopback collector even when DD_API_KEY is set", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACING_ENABLED", "1");
    vi.stubEnv("DD_API_KEY", "dd-test-key");
    vi.stubEnv("DD_OTLP_TRACES_ENDPOINT", LOOPBACK_ENDPOINT);

    expect(resolveTracingConfig()).toMatchObject({
      enabled: true,
      endpoint: LOOPBACK_ENDPOINT,
    });
    // Equality, not a subset match: `{}` inside toMatchObject accepts any headers.
    expect(resolveTracingConfig()).toHaveProperty("headers", {});
  });

  it("opts a non-Vercel runtime in explicitly", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACING_ENABLED", "true");
    vi.stubEnv("DD_API_KEY", "dd-test-key");
    vi.stubEnv("DD_OTLP_TRACES_ENDPOINT", ENDPOINT);

    expect(resolveTracingConfig().enabled).toBe(true);
  });
});

describe("resolveSampleRate", () => {
  it("defaults conservatively when unset", () => {
    clearTracingEnv();

    expect(resolveSampleRate()).toBe(0.1);
  });

  it("honours a valid configured rate", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACE_SAMPLE_RATE", "0.25");

    expect(resolveSampleRate()).toBe(0.25);
  });

  it("clamps an above-range rate to 1 rather than over-billing", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACE_SAMPLE_RATE", "17");

    expect(resolveSampleRate()).toBe(1);
  });

  it("clamps a negative rate to 0", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACE_SAMPLE_RATE", "-3");

    expect(resolveSampleRate()).toBe(0);
  });

  it("falls back to the default on an unparseable rate", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACE_SAMPLE_RATE", "aggressive");

    expect(resolveSampleRate()).toBe(0.1);
  });

  it("rejects a numeric prefix instead of reading it as a valid rate", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACE_SAMPLE_RATE", "1oops");

    expect(resolveSampleRate()).toBe(0.1);
  });

  it("rejects trailing garbage after a fractional rate", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACE_SAMPLE_RATE", "0.5%");

    expect(resolveSampleRate()).toBe(0.1);
  });
});

describe("resolveTracingConfig — generic OTLP destination (ISS-14430)", () => {
  it("exports to the generic endpoint with its headers, never the Datadog key", () => {
    stubEnabledEnv();
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", GENERIC_ENDPOINT);
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_HEADERS", GENERIC_HEADERS);

    expect(resolveTracingConfig()).toMatchObject({
      enabled: true,
      endpoint: GENERIC_ENDPOINT,
    });
    // Strict: a `dd-api-key` beside the Authorization header would hand the
    // Datadog key to another vendor.
    expect(resolveTracingConfig()).toHaveProperty("headers", {
      Authorization: GENERIC_AUTHORIZATION,
    });
  });

  it("splits several headers and percent-decodes each value", () => {
    stubEnabledEnv();
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", GENERIC_ENDPOINT);
    vi.stubEnv(
      "OTEL_EXPORTER_OTLP_TRACES_HEADERS",
      `${GENERIC_HEADERS}, X-Scope-OrgID = tenant%2Fa`
    );

    expect(resolveTracingConfig()).toHaveProperty("headers", {
      Authorization: GENERIC_AUTHORIZATION,
      "X-Scope-OrgID": "tenant/a",
    });
  });

  it("keeps the Datadog destination when neither generic variable is set", () => {
    stubEnabledEnv();

    expect(resolveTracingConfig()).toMatchObject({
      enabled: true,
      endpoint: ENDPOINT,
      headers: { "dd-api-key": "dd-test-key" },
    });
  });

  it("is still switched off by DD_TRACING_DISABLED", () => {
    stubEnabledEnv();
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", GENERIC_ENDPOINT);
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_HEADERS", GENERIC_HEADERS);
    vi.stubEnv("DD_TRACING_DISABLED", "1");

    expect(resolveTracingConfig()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.ExplicitlyDisabled,
    });
  });

  it("stays off outside a deployed runtime", () => {
    clearTracingEnv();
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", GENERIC_ENDPOINT);
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_HEADERS", GENERIC_HEADERS);

    expect(resolveTracingConfig()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.NotDeployed,
    });
  });

  it("refuses a remote generic endpoint with no headers, even with DD_API_KEY set", () => {
    stubEnabledEnv();
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", GENERIC_ENDPOINT);

    expect(resolveTracingConfig()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.MissingApiKey,
    });
  });

  it("sends nothing to a generic loopback collector given no headers", () => {
    clearTracingEnv();
    vi.stubEnv("DD_TRACING_ENABLED", "1");
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", LOOPBACK_ENDPOINT);

    expect(resolveTracingConfig()).toMatchObject({
      enabled: true,
      endpoint: LOOPBACK_ENDPOINT,
    });
    // Equality, not a subset match: `{}` inside toMatchObject accepts any headers.
    expect(resolveTracingConfig()).toHaveProperty("headers", {});
  });

  it.each([
    [
      "an endpoint that is not a URL",
      "otlp-gateway.example.test",
      GENERIC_HEADERS,
    ],
    [
      "an endpoint that is not http(s)",
      "ftp://otlp.example.test/v1/traces",
      GENERIC_HEADERS,
    ],
    ["a header with no value", GENERIC_ENDPOINT, "Authorization="],
    ["a header with no separator", GENERIC_ENDPOINT, "Authorization"],
    ["a header with no name", GENERIC_ENDPOINT, "=Basic%20MTIzOnRva2Vu"],
    ["a header name that is not a token", GENERIC_ENDPOINT, "Auth orization=x"],
    ["a broken percent-encoding", GENERIC_ENDPOINT, "Authorization=Basic%2"],
    [
      "a value that decodes to a line break",
      GENERIC_ENDPOINT,
      "Authorization=Basic%0D%0Ax",
    ],
    ["an empty pair", GENERIC_ENDPOINT, `${GENERIC_HEADERS},`],
    ["headers with no endpoint", undefined, GENERIC_HEADERS],
  ])("refuses %s rather than repairing it", (_label, endpoint, headers) => {
    stubEnabledEnv();
    if (endpoint !== undefined) {
      vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", endpoint);
    }
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_HEADERS", headers);

    expect(resolveTracingConfig()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.InvalidConfig,
    });
  });

  it("refuses OTEL_EXPORTER_OTLP_HEADERS without a traces endpoint, so it never reaches the Datadog intake", () => {
    stubEnabledEnv();
    vi.stubEnv(
      "OTEL_EXPORTER_OTLP_ENDPOINT",
      "https://otlp-gateway.example.test/otlp"
    );
    vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", GENERIC_HEADERS);

    expect(resolveTracingConfig()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.InvalidConfig,
    });
  });

  it("counts OTEL_EXPORTER_OTLP_HEADERS as the credential, under the traces headers", () => {
    stubEnabledEnv();
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", GENERIC_ENDPOINT);
    vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", GENERIC_HEADERS);

    expect(resolveTracingConfig()).toMatchObject({
      enabled: true,
      endpoint: GENERIC_ENDPOINT,
    });
    expect(resolveTracingConfig()).toHaveProperty("headers", {
      Authorization: GENERIC_AUTHORIZATION,
    });

    vi.stubEnv(
      "OTEL_EXPORTER_OTLP_HEADERS",
      "Authorization=Basic%20c2hhcmVk, X-Scope-OrgID=tenant-a"
    );
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_HEADERS", GENERIC_HEADERS);
    expect(resolveTracingConfig()).toHaveProperty("headers", {
      Authorization: GENERIC_AUTHORIZATION,
      "X-Scope-OrgID": "tenant-a",
    });
  });

  it("refuses a malformed OTEL_EXPORTER_OTLP_HEADERS beside a valid traces pair", () => {
    stubEnabledEnv();
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", GENERIC_ENDPOINT);
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_HEADERS", GENERIC_HEADERS);
    vi.stubEnv("OTEL_EXPORTER_OTLP_HEADERS", "Authorization=");

    expect(resolveTracingConfig()).toEqual({
      enabled: false,
      reason: TracingDisabledReason.InvalidConfig,
    });
  });

  it("rejects the same values in the env schema the apps extend", () => {
    clearTracingEnv();
    deleteEnvForTest("SKIP_ENV_VALIDATION");
    vi.spyOn(console, "error").mockImplementation(() => {
      // createEnv prints each rejection before throwing it
    });
    for (const [key, value] of [
      ["OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "otlp-gateway.example.test"],
      ["OTEL_EXPORTER_OTLP_TRACES_HEADERS", "Authorization="],
      ["OTEL_EXPORTER_OTLP_TRACES_HEADERS", "Authorization"],
    ]) {
      vi.stubEnv(key, value);
      expect(() => keys(), `${key}=${value}`).toThrow();
      vi.unstubAllEnvs();
    }

    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", GENERIC_ENDPOINT);
    vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_HEADERS", GENERIC_HEADERS);
    expect(keys()).toMatchObject({
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: GENERIC_ENDPOINT,
      OTEL_EXPORTER_OTLP_TRACES_HEADERS: {
        Authorization: GENERIC_AUTHORIZATION,
      },
    });
  });
});
