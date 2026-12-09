import {
  STS_FIXTURE_CREDENTIALS,
  STS_FIXTURE_REGION,
} from "@repo/http-service/test-support/sts-fixture";
import { log } from "@repo/observability/log";
import { ChannelKind } from "@repo/realtime-contract/channels";
import { REALTIME_INTERNAL_STS_AUDIENCE } from "@repo/realtime-contract/internal";
import { DocumentVersionSignalType } from "@repo/realtime-contract/signals";
import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { getVercelOidcToken } from "@vercel/oidc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: {
    REALTIME_INTERNAL_URL: undefined as string | undefined,
    REALTIME_INTERNAL_OIDC_AUDIENCE: undefined as string | undefined,
    AWS_REGION: undefined as string | undefined,
  },
  runsOnEcs: vi.fn(() => false),
}));

vi.mock("@/env", () => ({ env: mocks.env, runsOnEcs: mocks.runsOnEcs }));
vi.mock("@vercel/oidc", () => ({ getVercelOidcToken: vi.fn() }));

const INTERNAL_URL = "https://realtime.stage.example";
const OIDC_AUDIENCE = "https://realtime.stage.example/internal";
const CHANNEL = `${ChannelKind.DocumentVersions}:0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b:01a140d8-7298-7688-8841-0a3cc7d38719`;
const SIGNAL = {
  type: DocumentVersionSignalType.Published,
  data: { version: 4 },
};

async function publish() {
  vi.resetModules();
  const { realtimeServerClient } = await import("../server-client");
  return realtimeServerClient().publish(CHANNEL, SIGNAL);
}

function acceptingFetch() {
  const fetch = vi.fn((_url: URL | RequestInfo, _init?: RequestInit) =>
    Promise.resolve(new Response(null, { status: 202 }))
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

beforeEach(() => {
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
  vi.spyOn(log, "error").mockImplementation(() => undefined);
  mocks.runsOnEcs.mockReturnValue(false);
  mocks.env.REALTIME_INTERNAL_URL = undefined;
  mocks.env.REALTIME_INTERNAL_OIDC_AUDIENCE = undefined;
  mocks.env.AWS_REGION = undefined;
  vi.mocked(getVercelOidcToken).mockResolvedValue("oidc-token");
  vi.stubEnv("AWS_PROFILE", undefined);
  vi.stubEnv("AWS_ACCESS_KEY_ID", STS_FIXTURE_CREDENTIALS.accessKeyId);
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", STS_FIXTURE_CREDENTIALS.secretAccessKey);
  vi.stubEnv("AWS_SESSION_TOKEN", STS_FIXTURE_CREDENTIALS.sessionToken);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("realtimeServerClient", () => {
  it("answers not_configured without a request when the URL is unset", async () => {
    const fetch = acceptingFetch();

    expect(await publish()).toEqual({
      ok: false,
      failure: InternalCallFailure.NotConfigured,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("posts to /internal/publish with the Vercel OIDC bearer off ECS", async () => {
    mocks.env.REALTIME_INTERNAL_URL = INTERNAL_URL;
    mocks.env.REALTIME_INTERNAL_OIDC_AUDIENCE = OIDC_AUDIENCE;
    const fetch = acceptingFetch();

    expect(await publish()).toEqual({ ok: true });
    expect(getVercelOidcToken).toHaveBeenCalledWith({
      audience: OIDC_AUDIENCE,
    });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(`${INTERNAL_URL}/internal/publish`);
    expect(new Headers(init?.headers).get("authorization")).toBe(
      "Bearer oidc-token"
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      channel: CHANNEL,
      ...SIGNAL,
    });
  });

  it("signs with the STS caller identity, not an OIDC token, on ECS", async () => {
    mocks.runsOnEcs.mockReturnValue(true);
    mocks.env.REALTIME_INTERNAL_URL = INTERNAL_URL;
    mocks.env.AWS_REGION = STS_FIXTURE_REGION;
    const fetch = acceptingFetch();

    expect(await publish()).toEqual({ ok: true });
    expect(getVercelOidcToken).not.toHaveBeenCalled();
    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get(StsCallerHeader.Audience)).toBe(
      REALTIME_INTERNAL_STS_AUDIENCE
    );
    expect(headers.get("authorization")).toBeNull();
  });
});
