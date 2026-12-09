import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { STS_FIXTURE_REGION } from "@repo/http-service/test-support/sts-fixture";
import { log } from "@repo/observability/log";
import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import {
  LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS,
  REALTIME_TOKEN_KMS_ALGORITHM,
  type RealtimeTokenLocalKey,
} from "@repo/realtime-contract/token";
import { getVercelOidcToken } from "@vercel/oidc";
import { decodeJwt, decodeProtectedHeader, jwtVerify } from "jose";
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import {
  createInternalServiceCaller,
  parseInternalServiceConfig,
} from "../internal-call";

vi.mock("@vercel/oidc", () => ({ getVercelOidcToken: vi.fn() }));

const URL_BASE = "http://doc-sync:3050";
const AUDIENCE = "http://doc-sync:3050/internal";
const LOCAL_KID = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
const LOCAL_RSA = generateKeyPairSync("rsa", { modulusLength: 2048 });
const LOCAL_KEY: RealtimeTokenLocalKey = {
  kid: LOCAL_KID,
  privateKey: LOCAL_RSA.privateKey,
};
const EVENTS = {
  failed: { event: "fixture.call_failed", message: "fixture call failed" },
  notConfigured: {
    event: "fixture.not_configured",
    message: "fixture not configured",
  },
};
const BEARER = /^Bearer (.+)$/;

function capturing() {
  return vi.fn((_url: URL | RequestInfo, _init?: RequestInit) =>
    Promise.resolve(new Response(null, { status: 200 }))
  );
}

beforeEach(() => {
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
  vi.spyOn(log, "error").mockImplementation(() => undefined);
  vi.mocked(getVercelOidcToken).mockReset().mockResolvedValue("oidc-token");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parseInternalServiceConfig with a local key (PLN-2296 D1)", () => {
  it("signs with STS over the local key when given a region", () => {
    assert.deepEqual(
      parseInternalServiceConfig({
        internalUrl: URL_BASE,
        oidcAudience: AUDIENCE,
        sts: { audience: "doc-sync-internal", region: STS_FIXTURE_REGION },
        localPrivateKey: LOCAL_KEY,
      }),
      {
        url: URL_BASE,
        sts: { audience: "doc-sync-internal", region: STS_FIXTURE_REGION },
      }
    );
  });

  it("signs with the local key over Vercel OIDC, for the OIDC audience", () => {
    assert.deepEqual(
      parseInternalServiceConfig({
        internalUrl: URL_BASE,
        oidcAudience: AUDIENCE,
        localPrivateKey: LOCAL_KEY,
      }),
      { url: URL_BASE, local: { privateKey: LOCAL_KEY, audience: AUDIENCE } }
    );
  });

  it.each([
    ["Vercel's default audience", "https://vercel.com/closed-loop"],
    ["no audience", undefined],
  ])("is unset with %s, local key or not", (_label, oidcAudience) => {
    assert.equal(
      parseInternalServiceConfig({
        internalUrl: URL_BASE,
        oidcAudience,
        localPrivateKey: LOCAL_KEY,
      }),
      undefined
    );
  });
});

describe("a call with a local config", () => {
  it("carries a bearer the public half verifies, for the audience, expiring in 60 s", async () => {
    const fetch = capturing();
    const caller = createInternalServiceCaller({
      config: {
        url: URL_BASE,
        local: { privateKey: LOCAL_KEY, audience: AUDIENCE },
      },
      fetch,
      events: EVENTS,
    });

    const result = await caller.call({
      method: "GET",
      path: "/internal/fixture",
      timeoutMs: 1000,
    });

    assert.equal(result.ok, true);
    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    const token = BEARER.exec(headers.get("authorization") ?? "")?.[1] ?? "";
    assert.deepEqual(decodeProtectedHeader(token), {
      alg: REALTIME_TOKEN_KMS_ALGORITHM,
      kid: LOCAL_KID,
    });
    const { payload } = await jwtVerify(token, LOCAL_RSA.publicKey, {
      algorithms: [REALTIME_TOKEN_KMS_ALGORITHM],
      audience: AUDIENCE,
    });
    assert.equal(payload.aud, AUDIENCE);
    assert.equal(
      (payload.exp ?? 0) - (payload.iat ?? 0),
      LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS
    );
    assert.equal(headers.get(StsCallerHeader.StsUrl), null);
    assert.equal(vi.mocked(getVercelOidcToken).mock.calls.length, 0);
  });

  it("sets iat and exp from one clock read, so a second boundary between reads cannot stretch the lifetime", async () => {
    vi.stubGlobal(
      "Date",
      steppingClock(Date.UTC(2026, 10, 17, 12, 0, 0, LAST_MS_OF_SECOND))
    );
    const fetch = capturing();
    const caller = createInternalServiceCaller({
      config: {
        url: URL_BASE,
        local: { privateKey: LOCAL_KEY, audience: AUDIENCE },
      },
      fetch,
      events: EVENTS,
    });

    await caller.call({
      method: "GET",
      path: "/internal/fixture",
      timeoutMs: 1000,
    });

    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    const token = BEARER.exec(headers.get("authorization") ?? "")?.[1] ?? "";
    const { iat, exp } = decodeJwt(token);
    assert.equal((exp ?? 0) - (iat ?? 0), LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS);
  });

  it("signs a fresh token for each call", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 17, 12, 0, 0) });
    const fetch = capturing();
    const caller = createInternalServiceCaller({
      config: {
        url: URL_BASE,
        local: { privateKey: LOCAL_KEY, audience: AUDIENCE },
      },
      fetch,
      events: EVENTS,
    });
    const request = {
      method: "GET",
      path: "/internal/fixture",
      timeoutMs: 1000,
    } as const;

    await caller.call(request);
    vi.setSystemTime(Date.UTC(2026, 10, 17, 12, 0, 30));
    await caller.call(request);

    const tokens = fetch.mock.calls.map(
      ([, init]) => new Headers(init?.headers).get("authorization") ?? ""
    );
    assert.equal(tokens.length, 2);
    assert.notEqual(tokens[0], tokens[1]);
  });
});

const LAST_MS_OF_SECOND = 999;

function steppingClock(startMs: number) {
  const RealDate = Date;
  let nowMs = startMs;
  return class SteppingDate extends RealDate {
    constructor(...args: [] | [string | number | Date]) {
      super(args.length === 0 ? nowMs++ : args[0]);
    }

    static override now() {
      return nowMs++;
    }
  };
}
