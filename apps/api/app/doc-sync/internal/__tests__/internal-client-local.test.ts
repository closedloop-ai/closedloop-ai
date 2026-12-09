import { generateKeyPairSync } from "node:crypto";
import {
  STS_FIXTURE_CREDENTIALS,
  STS_FIXTURE_REGION,
} from "@repo/http-service/test-support/sts-fixture";
import { log } from "@repo/observability/log";
import { DOC_SYNC_INTERNAL_STS_AUDIENCE } from "@repo/realtime-contract/doc-sync-internal";
import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import {
  REALTIME_TOKEN_KMS_ALGORITHM,
  type RealtimeTokenLocalKey,
} from "@repo/realtime-contract/token";
import { getVercelOidcToken } from "@vercel/oidc";
import { jwtVerify } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OIDC_TOKEN } from "@/__tests__/support/doc-sync/internal/internal-client.test-fixtures";

const mocks = vi.hoisted(() => ({
  env: {
    DOC_SYNC_INTERNAL_URL: undefined as string | undefined,
    DOC_SYNC_INTERNAL_OIDC_AUDIENCE: undefined as string | undefined,
    DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY: undefined as
      | RealtimeTokenLocalKey
      | undefined,
    AWS_REGION: undefined as string | undefined,
  },
  runsOnEcs: vi.fn(() => false),
}));

vi.mock("@/env", () => ({ env: mocks.env, runsOnEcs: mocks.runsOnEcs }));
vi.mock("@vercel/oidc", () => ({ getVercelOidcToken: vi.fn() }));

const INTERNAL_URL = "http://doc-sync:3050";
const AUDIENCE = "http://doc-sync:3050/internal";
const TARGET = { orgId: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b" };
const LOCAL_RSA = generateKeyPairSync("rsa", { modulusLength: 2048 });
const LOCAL_KEY: RealtimeTokenLocalKey = {
  kid: "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d",
  privateKey: LOCAL_RSA.privateKey,
};
const BEARER = /^Bearer (.+)$/;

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

beforeEach(() => {
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
  vi.spyOn(log, "error").mockImplementation(() => undefined);
  vi.mocked(getVercelOidcToken).mockReset().mockResolvedValue(OIDC_TOKEN);
  vi.stubEnv("AWS_PROFILE", undefined);
  vi.stubEnv("AWS_ACCESS_KEY_ID", STS_FIXTURE_CREDENTIALS.accessKeyId);
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", STS_FIXTURE_CREDENTIALS.secretAccessKey);
  vi.stubEnv("AWS_SESSION_TOKEN", STS_FIXTURE_CREDENTIALS.sessionToken);
  mocks.runsOnEcs.mockReturnValue(false);
  Object.assign(mocks.env, {
    DOC_SYNC_INTERNAL_URL: INTERNAL_URL,
    DOC_SYNC_INTERNAL_OIDC_AUDIENCE: AUDIENCE,
    DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY: LOCAL_KEY,
    AWS_REGION: undefined,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("docSyncInternalClient with DOC_SYNC_INTERNAL_LOCAL_PRIVATE_KEY (PLN-2296 D1)", () => {
  it("off ECS, signs each call's bearer with the key for the OIDC audience, and mints no Vercel token", async () => {
    const fetch = answeringRevoke();

    const result = await (await client()).revoke(TARGET);

    expect(result).toEqual({ ok: true, value: { closedConnections: 0 } });
    const token =
      BEARER.exec(sentHeaders(fetch).get("authorization") ?? "")?.[1] ?? "";
    const { payload, protectedHeader } = await jwtVerify(
      token,
      LOCAL_RSA.publicKey,
      { algorithms: [REALTIME_TOKEN_KMS_ALGORITHM], audience: AUDIENCE }
    );
    expect(protectedHeader.kid).toBe(LOCAL_KEY.kid);
    expect(payload.aud).toBe(AUDIENCE);
    expect(getVercelOidcToken).not.toHaveBeenCalled();
  });

  it("on ECS, still sends the STS presign and no bearer", async () => {
    mocks.runsOnEcs.mockReturnValue(true);
    mocks.env.AWS_REGION = STS_FIXTURE_REGION;
    const fetch = answeringRevoke();

    await (await client()).revoke(TARGET);

    const headers = sentHeaders(fetch);
    expect(headers.get("authorization")).toBeNull();
    expect(headers.get(StsCallerHeader.Audience)).toBe(
      DOC_SYNC_INTERNAL_STS_AUDIENCE
    );
  });
});
