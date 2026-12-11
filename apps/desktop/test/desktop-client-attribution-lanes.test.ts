import assert from "node:assert/strict";
import { DesktopClientAttributionHeader } from "@repo/api/src/types/desktop-client-attribution";
import { afterEach, describe, test } from "vitest";
import { createDesktopTranscriptsClient } from "../src/main/transcript/desktop-transcripts-client.js";
import {
  applyDesktopClientAttribution,
  desktopInstallationId,
  resetDesktopClientAttribution,
  setDesktopClientAttributionResolver,
} from "../src/main/util/desktop-client-attribution-provider.js";
import {
  API_ORIGIN,
  createHarness,
} from "./cloud-api-fetch-ipc-test-harness.js";

const INSTALLATION_ID = "019c26aa-3c11-7bb2-8f04-1d7e5a9c3311";
const CLIENT_VERSION = "1.24.3";

afterEach(() => {
  resetDesktopClientAttribution();
});

describe("applyDesktopClientAttribution", () => {
  test("sets the published attribution on a Headers the caller built", () => {
    setDesktopClientAttributionResolver(() => ({
      installationId: INSTALLATION_ID,
      clientVersion: CLIENT_VERSION,
    }));
    const headers = applyDesktopClientAttribution(
      new Headers({ accept: "application/json" })
    );

    assert.equal(
      headers.get(DesktopClientAttributionHeader.InstallationId),
      INSTALLATION_ID
    );
    assert.equal(
      headers.get(DesktopClientAttributionHeader.ClientVersion),
      CLIENT_VERSION
    );
    assert.equal(headers.get("accept"), "application/json");
  });

  test("sets nothing before the composition root publishes", () => {
    const headers = applyDesktopClientAttribution(new Headers());

    assert.equal(
      headers.has(DesktopClientAttributionHeader.InstallationId),
      false
    );
    assert.equal(
      headers.has(DesktopClientAttributionHeader.ClientVersion),
      false
    );
  });

  test("leaves a header the caller already set", () => {
    setDesktopClientAttributionResolver(() => ({
      clientVersion: CLIENT_VERSION,
    }));
    const headers = applyDesktopClientAttribution(
      new Headers({
        [DesktopClientAttributionHeader.ClientVersion]: "9.9.9",
      })
    );

    assert.equal(
      headers.get(DesktopClientAttributionHeader.ClientVersion),
      "9.9.9"
    );
  });
});

describe("cloud-api fetch bridge attribution", () => {
  test("stamps the published attribution on the upstream request", async () => {
    setDesktopClientAttributionResolver(() => ({
      installationId: INSTALLATION_ID,
      clientVersion: CLIENT_VERSION,
    }));
    const { invoke, fetchCalls } = createHarness();

    await invoke({ method: "GET", path: "/agent-sessions" });

    assert.equal(fetchCalls.length, 1);
    const headers = new Headers(fetchCalls[0]?.init.headers);
    assert.equal(
      headers.get(DesktopClientAttributionHeader.InstallationId),
      INSTALLATION_ID
    );
    assert.equal(
      headers.get(DesktopClientAttributionHeader.ClientVersion),
      CLIENT_VERSION
    );
    assert.equal(headers.get("Authorization"), "Bearer real-access-token");
    assert.equal(fetchCalls[0]?.url.origin, API_ORIGIN);
  });

  test("sends no attribution before the composition root publishes", async () => {
    const { invoke, fetchCalls } = createHarness();

    await invoke({ method: "GET", path: "/agent-sessions" });

    const headers = new Headers(fetchCalls[0]?.init.headers);
    assert.equal(
      headers.has(DesktopClientAttributionHeader.InstallationId),
      false
    );
    assert.equal(
      headers.has(DesktopClientAttributionHeader.ClientVersion),
      false
    );
  });
});

const TRANSCRIPT_SYNC_PLAN_REQUEST = {
  computeTargetId: "ct-1",
  externalSessionId: "sess-1",
  fileKey: "main",
  sourceHarness: "claude",
  sourcePathHash: "hash-1",
  sourceMtime: 1000,
  planEndOffset: 100,
} as const;

async function syncPlanRequestHeaders(): Promise<Headers> {
  let captured: HeadersInit | undefined;
  const client = createDesktopTranscriptsClient({
    fetch: (_url, init) => {
      captured = init?.headers;
      return Promise.resolve(
        new Response("unavailable", { status: 503 })
      ) as ReturnType<typeof fetch>;
    },
    getAccessToken: () => Promise.resolve("token"),
    getApiOrigin: () => "https://api.test",
  });
  await client
    .syncPlan(
      TRANSCRIPT_SYNC_PLAN_REQUEST as unknown as Parameters<
        ReturnType<typeof createDesktopTranscriptsClient>["syncPlan"]
      >[0]
    )
    .catch(() => undefined);
  return new Headers(captured);
}

describe("transcript control POST attribution", () => {
  test("stamps the published attribution on the control POST", async () => {
    setDesktopClientAttributionResolver(() => ({
      installationId: INSTALLATION_ID,
      clientVersion: CLIENT_VERSION,
    }));

    const headers = await syncPlanRequestHeaders();

    assert.equal(
      headers.get(DesktopClientAttributionHeader.InstallationId),
      INSTALLATION_ID
    );
    assert.equal(
      headers.get(DesktopClientAttributionHeader.ClientVersion),
      CLIENT_VERSION
    );
    assert.equal(headers.get("Authorization"), "Bearer token");
  });

  test("sends no attribution before the composition root publishes", async () => {
    const headers = await syncPlanRequestHeaders();

    assert.equal(
      headers.has(DesktopClientAttributionHeader.InstallationId),
      false
    );
    assert.equal(
      headers.has(DesktopClientAttributionHeader.ClientVersion),
      false
    );
  });
});

describe("desktopInstallationId (ISS-11838)", () => {
  test("reads the published installation id", () => {
    setDesktopClientAttributionResolver(() => ({
      installationId: INSTALLATION_ID,
      clientVersion: CLIENT_VERSION,
    }));

    assert.equal(desktopInstallationId(), INSTALLATION_ID);
  });

  test("is undefined before publication and when the resolver throws", () => {
    assert.equal(desktopInstallationId(), undefined);

    setDesktopClientAttributionResolver(() => {
      throw new Error("store not ready");
    });
    assert.equal(desktopInstallationId(), undefined);
  });
});
