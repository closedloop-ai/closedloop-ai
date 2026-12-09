import assert from "node:assert/strict";
import { createInternalStsVerifier } from "@repo/http-service/internal-sts";
import {
  fakeSts,
  rememberingStsReplayCache,
  STS_FIXTURE_CREDENTIALS,
  STS_FIXTURE_REGION,
  STS_FIXTURE_ROLE_ARN,
} from "@repo/http-service/test-support/sts-fixture";
import { log } from "@repo/observability/log";
import { DOC_SYNC_INTERNAL_STS_AUDIENCE } from "@repo/realtime-contract/doc-sync-internal";
import { REALTIME_INTERNAL_STS_AUDIENCE } from "@repo/realtime-contract/internal";
import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import { getVercelOidcToken } from "@vercel/oidc";
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import {
  createInternalServiceCaller,
  InternalCallFailure,
  type InternalServiceConfig,
  parseInternalServiceConfig,
} from "../internal-call";
import {
  createRealtimeServerClient,
  parseRealtimeInternalConfig,
} from "../internal-client";

vi.mock("@vercel/oidc", () => ({ getVercelOidcToken: vi.fn() }));

const URL_BASE = "http://service.internal:3050";
const OIDC_AUDIENCE = "internal-call-fixture";
const AUDIENCE = "service-internal";
const STS_CONFIG: InternalServiceConfig = {
  url: URL_BASE,
  sts: { audience: AUDIENCE, region: STS_FIXTURE_REGION },
};
const EVENTS = {
  failed: { event: "fixture.call_failed", message: "fixture call failed" },
  notConfigured: {
    event: "fixture.not_configured",
    message: "fixture not configured",
  },
};
const PATH = "/internal/fixture";
const ORG_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

function stubEnvCredentials() {
  vi.stubEnv("AWS_PROFILE", undefined);
  vi.stubEnv("AWS_ACCESS_KEY_ID", STS_FIXTURE_CREDENTIALS.accessKeyId);
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", STS_FIXTURE_CREDENTIALS.secretAccessKey);
  vi.stubEnv("AWS_SESSION_TOKEN", STS_FIXTURE_CREDENTIALS.sessionToken);
}

function capturing(status = 200) {
  return vi.fn((_url: URL | RequestInfo, _init?: RequestInit) =>
    Promise.resolve(new Response(null, { status }))
  );
}

function sentHeaders(fetch: ReturnType<typeof capturing>): Headers {
  return new Headers(fetch.mock.calls[0]?.[1]?.headers);
}

beforeEach(() => {
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
  vi.spyOn(log, "error").mockImplementation(() => undefined);
  vi.mocked(getVercelOidcToken).mockReset().mockResolvedValue("token");
  stubEnvCredentials();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("parseInternalServiceConfig with sts (ISS-13108)", () => {
  it("signs with STS when given a region, whatever the OIDC audience", () => {
    for (const oidcAudience of [undefined, OIDC_AUDIENCE]) {
      assert.deepEqual(
        parseInternalServiceConfig({
          internalUrl: URL_BASE,
          oidcAudience,
          sts: { audience: AUDIENCE, region: STS_FIXTURE_REGION },
        }),
        STS_CONFIG
      );
    }
  });

  it("falls back to the OIDC audience when sts carries no region", () => {
    assert.deepEqual(
      parseInternalServiceConfig({
        internalUrl: URL_BASE,
        oidcAudience: OIDC_AUDIENCE,
        sts: { audience: AUDIENCE, region: " " },
      }),
      { url: URL_BASE, oidcAudience: OIDC_AUDIENCE }
    );
    assert.equal(
      parseInternalServiceConfig({
        internalUrl: URL_BASE,
        oidcAudience: undefined,
        sts: { audience: AUDIENCE, region: undefined },
      }),
      undefined
    );
  });

  it("is unset without a usable URL, sts or not", () => {
    assert.equal(
      parseInternalServiceConfig({
        internalUrl: "not a url",
        oidcAudience: undefined,
        sts: { audience: AUDIENCE, region: STS_FIXTURE_REGION },
      }),
      undefined
    );
  });
});

describe("a call with an sts config", () => {
  it("carries the audience and a presign, and no bearer", async () => {
    const fetch = capturing();
    const caller = createInternalServiceCaller({
      config: STS_CONFIG,
      fetch,
      events: EVENTS,
    });

    const result = await caller.call({
      method: "POST",
      path: PATH,
      body: { a: 1 },
      timeoutMs: 1000,
    });

    assert.equal(result.ok, true);
    const headers = sentHeaders(fetch);
    assert.equal(headers.get("authorization"), null);
    assert.equal(headers.get(StsCallerHeader.Audience), AUDIENCE);
    assert.equal(headers.get("content-type"), "application/json");
    const stsUrl = new URL(headers.get(StsCallerHeader.StsUrl) ?? "");
    assert.equal(stsUrl.hostname, `sts.${STS_FIXTURE_REGION}.amazonaws.com`);
    assert.equal(vi.mocked(getVercelOidcToken).mock.calls.length, 0);
  });

  it("is admitted by the receiving service's verifier for its audience and role", async () => {
    const fetch = capturing();
    await createInternalServiceCaller({
      config: STS_CONFIG,
      fetch,
      events: EVENTS,
    }).call({ method: "GET", path: PATH, timeoutMs: 1000 });
    const headers = sentHeaders(fetch);
    const verify = createInternalStsVerifier(
      { allowedRoleArns: [STS_FIXTURE_ROLE_ARN], region: STS_FIXTURE_REGION },
      {
        audience: AUDIENCE,
        fetch: fakeSts(),
        replayCache: rememberingStsReplayCache(),
      }
    );

    assert.deepEqual(
      await verify({
        audience: headers.get(StsCallerHeader.Audience) ?? undefined,
        stsUrl: headers.get(StsCallerHeader.StsUrl) ?? "",
      }),
      { ok: true }
    );
  });

  it("goes unsent as token_unavailable when no credentials resolve", async () => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", undefined);
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", undefined);
    vi.stubEnv("AWS_SESSION_TOKEN", undefined);
    vi.stubEnv("AWS_CONFIG_FILE", "/nonexistent/aws-config");
    vi.stubEnv("AWS_SHARED_CREDENTIALS_FILE", "/nonexistent/aws-credentials");
    vi.stubEnv("AWS_EC2_METADATA_DISABLED", "true");
    vi.stubEnv("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", undefined);
    vi.stubEnv("AWS_CONTAINER_CREDENTIALS_FULL_URI", undefined);
    vi.stubEnv("AWS_WEB_IDENTITY_TOKEN_FILE", undefined);
    const fetch = capturing();

    const result = await createInternalServiceCaller({
      config: STS_CONFIG,
      fetch,
      events: EVENTS,
    }).call({ method: "GET", path: PATH, timeoutMs: 1000 });

    assert.deepEqual(result, {
      ok: false,
      failure: InternalCallFailure.TokenUnavailable,
    });
    assert.equal(fetch.mock.calls.length, 0);
  });
});

describe("the realtime client on ECS", () => {
  it("signs for realtime's audience, which doc-sync's verifier refuses", async () => {
    const fetch = capturing(202);
    const config = parseRealtimeInternalConfig({
      internalUrl: URL_BASE,
      oidcAudience: undefined,
      stsRegion: STS_FIXTURE_REGION,
    });
    const client = createRealtimeServerClient({ config, fetch });

    assert.deepEqual(await client.revoke({ orgId: ORG_ID }), { ok: true });
    const headers = sentHeaders(fetch);
    const presented = {
      audience: headers.get(StsCallerHeader.Audience) ?? undefined,
      stsUrl: headers.get(StsCallerHeader.StsUrl) ?? "",
    };
    const verifierConfig = {
      allowedRoleArns: [STS_FIXTURE_ROLE_ARN],
      region: STS_FIXTURE_REGION,
    };

    assert.equal(presented.audience, REALTIME_INTERNAL_STS_AUDIENCE);
    assert.deepEqual(
      await createInternalStsVerifier(verifierConfig, {
        audience: REALTIME_INTERNAL_STS_AUDIENCE,
        fetch: fakeSts(),
        replayCache: rememberingStsReplayCache(),
      })(presented),
      { ok: true }
    );
    assert.equal(
      (
        await createInternalStsVerifier(verifierConfig, {
          audience: DOC_SYNC_INTERNAL_STS_AUDIENCE,
          fetch: fakeSts(),
          replayCache: rememberingStsReplayCache(),
        })(presented)
      ).ok,
      false
    );
  });

  it("keeps the OIDC bearer when no STS region is passed", async () => {
    const fetch = capturing(202);
    const client = createRealtimeServerClient({
      config: parseRealtimeInternalConfig({
        internalUrl: URL_BASE,
        oidcAudience: OIDC_AUDIENCE,
      }),
      fetch,
    });

    await client.revoke({ orgId: ORG_ID });

    const headers = sentHeaders(fetch);
    assert.equal(headers.get("authorization"), "Bearer token");
    assert.equal(headers.get(StsCallerHeader.StsUrl), null);
  });
});
