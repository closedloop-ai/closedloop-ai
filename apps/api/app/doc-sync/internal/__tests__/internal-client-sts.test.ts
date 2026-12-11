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
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { getVercelOidcToken } from "@vercel/oidc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OIDC_TOKEN } from "@/__tests__/support/doc-sync/internal/internal-client.test-fixtures";

const mocks = vi.hoisted(() => ({
  env: {
    DOC_SYNC_INTERNAL_URL: undefined as string | undefined,
    DOC_SYNC_INTERNAL_OIDC_AUDIENCE: undefined as string | undefined,
    AWS_REGION: undefined as string | undefined,
  },
  runsOnEcs: vi.fn(() => false),
}));

vi.mock("@/env", () => ({ env: mocks.env, runsOnEcs: mocks.runsOnEcs }));
vi.mock("@vercel/oidc", () => ({ getVercelOidcToken: vi.fn() }));

const INTERNAL_URL = "https://doc-sync.stage.example";
const OIDC_AUDIENCE = "https://doc-sync.stage.example/internal";
const TARGET = { orgId: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b" };

async function client() {
  vi.resetModules();
  const { docSyncInternalClient } = await import("../internal-client");
  return docSyncInternalClient();
}

function answeringRevoke() {
  const fetch = vi.fn((_url: URL | RequestInfo, _init?: RequestInit) =>
    Promise.resolve(Response.json({ closedConnections: 0 }))
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function sentHeaders(fetch: ReturnType<typeof answeringRevoke>): Headers {
  return new Headers(fetch.mock.calls[0]?.[1]?.headers);
}

function onEcs(env: Partial<typeof mocks.env>) {
  mocks.runsOnEcs.mockReturnValue(true);
  Object.assign(mocks.env, env);
}

beforeEach(() => {
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
  vi.spyOn(log, "error").mockImplementation(() => undefined);
  vi.mocked(getVercelOidcToken).mockReset().mockResolvedValue(OIDC_TOKEN);
  vi.stubEnv("AWS_PROFILE", undefined);
  vi.stubEnv("AWS_ACCESS_KEY_ID", STS_FIXTURE_CREDENTIALS.accessKeyId);
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", STS_FIXTURE_CREDENTIALS.secretAccessKey);
  vi.stubEnv("AWS_SESSION_TOKEN", STS_FIXTURE_CREDENTIALS.sessionToken);
  mocks.runsOnEcs.mockReturnValue(false);
  mocks.env.DOC_SYNC_INTERNAL_URL = undefined;
  mocks.env.DOC_SYNC_INTERNAL_OIDC_AUDIENCE = undefined;
  mocks.env.AWS_REGION = undefined;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("docSyncInternalClient on ECS (ISS-13108)", () => {
  it("signs every call with an STS presign for doc-sync's audience, and sends no bearer", async () => {
    onEcs({
      DOC_SYNC_INTERNAL_URL: INTERNAL_URL,
      AWS_REGION: STS_FIXTURE_REGION,
    });
    const fetch = answeringRevoke();

    const result = await (await client()).revoke(TARGET);

    expect(result).toEqual({ ok: true, value: { closedConnections: 0 } });
    const headers = sentHeaders(fetch);
    expect(headers.get("authorization")).toBeNull();
    expect(headers.get(StsCallerHeader.Audience)).toBe(
      DOC_SYNC_INTERNAL_STS_AUDIENCE
    );
    expect(getVercelOidcToken).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("sends a presign doc-sync's verifier admits, and realtime's refuses", async () => {
    onEcs({
      DOC_SYNC_INTERNAL_URL: INTERNAL_URL,
      AWS_REGION: STS_FIXTURE_REGION,
    });
    const fetch = answeringRevoke();
    await (await client()).revoke(TARGET);
    const headers = sentHeaders(fetch);
    const presented = {
      audience: headers.get(StsCallerHeader.Audience) ?? undefined,
      stsUrl: headers.get(StsCallerHeader.StsUrl) ?? "",
    };
    const config = {
      allowedRoleArns: [STS_FIXTURE_ROLE_ARN],
      region: STS_FIXTURE_REGION,
    };

    const docSync = await createInternalStsVerifier(config, {
      audience: DOC_SYNC_INTERNAL_STS_AUDIENCE,
      fetch: fakeSts(),
      replayCache: rememberingStsReplayCache(),
    })(presented);
    const realtime = await createInternalStsVerifier(config, {
      audience: REALTIME_INTERNAL_STS_AUDIENCE,
      fetch: fakeSts(),
      replayCache: rememberingStsReplayCache(),
    })(presented);

    expect(docSync).toEqual({ ok: true });
    expect(realtime.ok).toBe(false);
  });

  it.each([
    ["the URL", { AWS_REGION: STS_FIXTURE_REGION }],
    ["AWS_REGION", { DOC_SYNC_INTERNAL_URL: INTERNAL_URL }],
  ])("is not_configured, with no request, without %s", async (_label, env) => {
    onEcs(env);
    const fetch = answeringRevoke();

    const result = await (await client()).revoke(TARGET);

    expect(result).toEqual({
      ok: false,
      failure: InternalCallFailure.NotConfigured,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("docSyncInternalClient off ECS", () => {
  it("keeps the Vercel OIDC bearer, even with AWS_REGION set", async () => {
    Object.assign(mocks.env, {
      DOC_SYNC_INTERNAL_URL: INTERNAL_URL,
      DOC_SYNC_INTERNAL_OIDC_AUDIENCE: OIDC_AUDIENCE,
      AWS_REGION: STS_FIXTURE_REGION,
    });
    const fetch = answeringRevoke();

    await (await client()).revoke(TARGET);

    const headers = sentHeaders(fetch);
    expect(headers.get("authorization")).toBe(`Bearer ${OIDC_TOKEN}`);
    expect(headers.get(StsCallerHeader.StsUrl)).toBeNull();
    expect(getVercelOidcToken).toHaveBeenCalledWith({
      audience: OIDC_AUDIENCE,
    });
  });
});
