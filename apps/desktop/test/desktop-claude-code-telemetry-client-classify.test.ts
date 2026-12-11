import assert from "node:assert/strict";
import { DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { describe, it, vi } from "vitest";
import {
  createDesktopClaudeCodeTelemetryClient,
  type DesktopClaudeCodeTelemetryClientOptions,
  DesktopClaudeCodeTelemetryClientResultKind,
} from "../src/main/dashboard/desktop-claude-code-telemetry-client.js";

const ORIGIN = "https://api.example.test";
const ACK = {
  accepted: true,
  protocolVersion: DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
};
const INPUT = { dropCounters: [] };

type FetchCall = { url: string; authorization: string | null };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeClient(
  overrides: Partial<DesktopClaudeCodeTelemetryClientOptions> & {
    response?: () => Response | Promise<Response>;
  } = {}
) {
  const calls: FetchCall[] = [];
  const respond = overrides.response ?? (() => jsonResponse(200, ACK));
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    calls.push({
      url: String(input),
      authorization: headers.get("Authorization"),
    });
    return await respond();
  };
  const client = createDesktopClaudeCodeTelemetryClient({
    fetch: fetchImpl,
    getAccessToken: async () => "access-token",
    getApiOrigin: () => ORIGIN,
    getComputeTargetId: () => "ct-1",
    ...overrides,
  });
  return { client, calls };
}

describe("lane-wide preconditions", () => {
  it("is unavailable without an origin and never fetches", async () => {
    const { client, calls } = makeClient({ getApiOrigin: () => undefined });
    assert.deepEqual(await client.syncSession(INPUT), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Unavailable,
    });
    assert.equal(calls.length, 0);
  });

  it("is unavailable without a compute target", async () => {
    const { client, calls } = makeClient({ getComputeTargetId: () => null });
    assert.deepEqual(await client.syncSession(INPUT), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Unavailable,
    });
    assert.equal(calls.length, 0);
  });

  it("falls back to the API key when there is no access token", async () => {
    const { client, calls } = makeClient({
      getAccessToken: async () => null,
      getApiKey: () => "sk_live_key",
    });
    const result = await client.syncSession(INPUT);
    assert.equal(result.kind, DesktopClaudeCodeTelemetryClientResultKind.Ack);
    assert.equal(calls[0]?.authorization, "Bearer sk_live_key");
    assert.ok(calls[0]?.url.includes("computeTargetId=ct-1"));
  });

  it("is unavailable with neither a token nor an API key getter", async () => {
    const { client, calls } = makeClient({ getAccessToken: async () => null });
    assert.deepEqual(await client.syncSession(INPUT), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Unavailable,
    });
    assert.equal(calls.length, 0);
  });
});

describe("supersession rechecks", () => {
  it("defers before resolving credentials when already superseded", async () => {
    const getAccessToken = vi.fn(async () => "access-token");
    const { client, calls } = makeClient({ getAccessToken });
    assert.deepEqual(await client.syncSession(INPUT, () => false), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred,
    });
    assert.equal(getAccessToken.mock.calls.length, 0);
    assert.equal(calls.length, 0);
  });

  it("defers when superseded during token resolution", async () => {
    let live = true;
    const { client, calls } = makeClient({
      getAccessToken: () => {
        live = false;
        return Promise.resolve("access-token");
      },
    });
    assert.deepEqual(await client.syncSession(INPUT, () => live), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred,
    });
    assert.equal(calls.length, 0);
  });

  it("skips the API key fallback when superseded during token resolution", async () => {
    let live = true;
    const getApiKey = vi.fn(() => "sk_live_key");
    const { client, calls } = makeClient({
      getAccessToken: () => {
        live = false;
        return Promise.resolve(null);
      },
      getApiKey,
    });
    assert.deepEqual(await client.syncSession(INPUT, () => live), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred,
    });
    assert.equal(getApiKey.mock.calls.length, 0);
    assert.equal(calls.length, 0);
  });

  it("defers when superseded while the request is in flight", async () => {
    let live = true;
    const { client } = makeClient({
      response: () => {
        live = false;
        return jsonResponse(200, ACK);
      },
    });
    assert.deepEqual(await client.syncSession(INPUT, () => live), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred,
    });
  });

  it("defers when a fetch throws after supersession", async () => {
    let live = true;
    const { client } = makeClient({
      response: () => {
        live = false;
        throw new Error("socket closed");
      },
    });
    assert.deepEqual(await client.syncSession(INPUT, () => live), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred,
    });
  });

  it("defers when superseded while the body is read", async () => {
    let live = true;
    const response = jsonResponse(200, ACK);
    const originalJson = response.json.bind(response);
    response.json = async () => {
      live = false;
      return await originalJson();
    };
    const { client } = makeClient({ response: () => response });
    assert.deepEqual(await client.syncSession(INPUT, () => live), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Deferred,
    });
  });
});

describe("response taxonomy", () => {
  for (const status of [404, 410, 501]) {
    it(`reads ${status} as unavailable`, async () => {
      const { client } = makeClient({
        response: () => jsonResponse(status, {}),
      });
      assert.deepEqual(await client.syncSession(INPUT, () => true), {
        kind: DesktopClaudeCodeTelemetryClientResultKind.Unavailable,
        status,
      });
    });
  }

  it("reads 400 as rejected", async () => {
    const { client } = makeClient({ response: () => jsonResponse(400, {}) });
    assert.deepEqual(await client.syncSession(INPUT), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Rejected,
      status: 400,
    });
  });

  it("reads any other non-ok status as retry", async () => {
    const { client } = makeClient({ response: () => jsonResponse(413, {}) });
    assert.deepEqual(await client.syncSession(INPUT), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Retry,
      status: 413,
      error: "claude code telemetry sync returned HTTP 413",
    });
  });

  it("reads an unparseable ack as retry", async () => {
    const { client } = makeClient({
      response: () => new Response("not json", { status: 200 }),
    });
    assert.deepEqual(await client.syncSession(INPUT), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Retry,
      error: "claude code telemetry sync returned an invalid ack",
    });
  });

  it("unwraps an enveloped ack", async () => {
    const { client } = makeClient({
      response: () => jsonResponse(200, { success: true, data: ACK }),
    });
    assert.deepEqual(await client.syncSession(INPUT), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Ack,
      ack: ACK,
    });
  });

  it("carries an Error message on a thrown fetch", async () => {
    const { client } = makeClient({
      response: () => {
        throw new Error("socket closed");
      },
    });
    assert.deepEqual(await client.syncSession(INPUT), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Retry,
      error: "socket closed",
    });
  });

  it("stringifies a non-Error throw", async () => {
    const { client } = makeClient({
      response: () => Promise.reject("plain string"),
    });
    assert.deepEqual(await client.syncSession(INPUT), {
      kind: DesktopClaudeCodeTelemetryClientResultKind.Retry,
      error: "plain string",
    });
  });
});
