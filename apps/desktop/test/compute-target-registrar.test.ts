import assert from "node:assert/strict";
import { COMPUTE_TARGET_REGISTRATION_INTERVAL_MS } from "@repo/api/src/types/compute-target-heartbeat";
import { afterEach, describe, test, vi } from "vitest";
import {
  DESKTOP_POP_GATEWAY_ID_HEADER,
  DESKTOP_POP_SIGNATURE_HEADER,
  DESKTOP_POP_TIMESTAMP_HEADER,
  type DesktopPopHeaders,
  type DesktopPopSigningRequest,
} from "../src/main/auth/desktop-pop.js";
import type { CloudSocketStatus } from "../src/main/cloud/cloud-protocol.js";
import {
  type ComputeTargetApiKeyAuth,
  ComputeTargetRegistrar,
  type ComputeTargetRegistrarOptions,
  ComputeTargetRegistrationFailure,
} from "../src/main/cloud/compute-target-registrar.js";
import type { DesktopAccountAdmission } from "../src/main/session/desktop-account-admission.js";
import {
  CloudSocketDegradedReason,
  CloudSocketError,
  CloudSocketState,
} from "../src/shared/cloud-socket-error.js";
import { ALL_SERVER_CAPABILITIES } from "./helpers/daemon-cloud-stub.js";

const API_ORIGIN = "https://api.test";
const TARGET_ID = "target-1";
const API_KEY = "sk_live_stored";
const POP_HEADERS: DesktopPopHeaders = {
  [DESKTOP_POP_GATEWAY_ID_HEADER]: "gateway-1",
  [DESKTOP_POP_TIMESTAMP_HEADER]: "1800000000",
  [DESKTOP_POP_SIGNATURE_HEADER]: "signature",
};
const REGISTRATION_BODY = {
  machineName: "machine-1",
  platform: "darwin",
  capabilities: { desktopClientVersion: "1.2.3" },
  gatewayId: "gateway-1",
};

type Reply = { status: number; body?: unknown } | Error;
type Sent = {
  url: string;
  method: string | undefined;
  body: unknown;
  headers: Record<string, string>;
};

function okBody(extra: Record<string, unknown> = {}) {
  return { success: true, data: { id: TARGET_ID, ...extra } };
}

function harness(
  replies: Reply[],
  overrides: Partial<ComputeTargetRegistrarOptions> = {}
) {
  const statuses: CloudSocketStatus[] = [];
  const registered: Array<{ id: string; capabilities: unknown }> = [];
  const unauthorized: string[] = [];
  const refused: Array<{ failure: string; httpStatus: number }> = [];
  const sent: Sent[] = [];
  const registrar = new ComputeTargetRegistrar({
    getAccessToken: () => Promise.resolve("token-1"),
    getApiOrigin: () => API_ORIGIN,
    onUnauthorized: (rejected) => unauthorized.push(rejected),
    getRegistrationBody: () => REGISTRATION_BODY,
    onRegistered: (id, capabilities) => registered.push({ id, capabilities }),
    onStatusChange: (status) => statuses.push(status),
    onRefused: (failure, httpStatus) => refused.push({ failure, httpStatus }),
    logWarning: () => undefined,
    refreshMs: 1000,
    fetchImpl: (url, init) => {
      sent.push({
        url: String(url),
        method: init?.method,
        body: JSON.parse(String(init?.body)),
        headers: init?.headers as Record<string, string>,
      });
      const reply = replies.shift() ?? { status: 500 };
      if (reply instanceof Error) {
        return Promise.reject(reply);
      }
      return Promise.resolve(
        new Response(JSON.stringify(reply.body ?? {}), {
          status: reply.status,
        })
      );
    },
    ...overrides,
  });
  return { registrar, statuses, registered, unauthorized, refused, sent };
}

function noSession(
  apiKeyAuth: ComputeTargetApiKeyAuth | null,
  diagnostic: "available" | "missing" | "undecryptable" = "missing"
): Partial<ComputeTargetRegistrarOptions> {
  return {
    getAccessToken: () => Promise.resolve(null),
    getApiKeyAuth: () => Promise.resolve(apiKeyAuth),
    getApiKeyDiagnostic: () => diagnostic,
  };
}

function admission(generation: number): DesktopAccountAdmission {
  return { userId: "user-1", organizationId: "org-1", generation };
}

async function tick(h: ReturnType<typeof harness>): Promise<void> {
  await vi.advanceTimersByTimeAsync(1000);
  await h.registrar.settled();
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ComputeTargetRegistrar", () => {
  test("sends the account-scoped identity separately from the reported hostname", async () => {
    const machineIdentityDigest = "a".repeat(64);
    const getMachineIdentityDigest = vi.fn(async () => machineIdentityDigest);
    const account = admission(1);
    const options = {
      getAccountAdmission: () => account,
      getMachineIdentityDigest,
    };
    const h = harness([{ status: 200, body: okBody() }], options);
    h.registrar.restart();
    await h.registrar.settled();
    h.registrar.stop();
    assert.deepEqual(h.sent[0]?.body, {
      ...REGISTRATION_BODY,
      machineIdentityDigest,
      supportedOperations: [],
    });
    assert.deepEqual(getMachineIdentityDigest.mock.calls, [[account]]);
  });

  test("drops an in-flight identity probe after the account changes", async () => {
    let account = admission(1);
    let finishProbe: (digest: string) => void = () => undefined;
    const digest = new Promise<string>((resolve) => {
      finishProbe = resolve;
    });
    let probeStarted: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => {
      probeStarted = resolve;
    });
    const h = harness([], {
      getAccountAdmission: () => account,
      getMachineIdentityDigest: () => {
        probeStarted();
        return digest;
      },
    });
    h.registrar.restart();
    await entered;
    account = admission(2);
    finishProbe("a".repeat(64));
    await h.registrar.settled();
    h.registrar.stop();
    assert.deepEqual(h.sent, []);
  });

  test("omits the optional identity when the operating system cannot supply one, without logging the failure", async () => {
    const logWarning = vi.fn();
    const h = harness([{ status: 200, body: okBody() }], {
      getAccountAdmission: () => admission(1),
      getMachineIdentityDigest: () =>
        Promise.reject(new Error("synthetic OS identity probe failure")),
      logWarning,
    });
    h.registrar.restart();
    await h.registrar.settled();
    h.registrar.stop();
    assert.deepEqual(h.sent[0]?.body, {
      ...REGISTRATION_BODY,
      supportedOperations: [],
    });
    assert.deepEqual(logWarning.mock.calls, []);
  });
  test("goes online with the server's capabilities, registering after the identity lands", async () => {
    const h = harness([
      {
        status: 200,
        body: okBody({ serverCapabilities: ALL_SERVER_CAPABILITIES }),
      },
    ]);
    h.registrar.restart();
    await h.registrar.settled();
    h.registrar.stop();

    assert.deepEqual(h.registered, [
      { id: TARGET_ID, capabilities: ALL_SERVER_CAPABILITIES },
    ]);
    assert.deepEqual(h.statuses.at(-2), {
      state: CloudSocketState.Online,
      targetId: TARGET_ID,
      mintingApiOrigin: API_ORIGIN,
    });
  });

  test("sends the client's body and advertises no operations, so nothing can dispatch to it", async () => {
    const h = harness([{ status: 200, body: okBody() }]);
    h.registrar.restart();
    await h.registrar.settled();
    h.registrar.stop();

    assert.deepEqual(h.sent[0]?.body, {
      ...REGISTRATION_BODY,
      supportedOperations: [],
    });
  });

  test("re-registers every COMPUTE_TARGET_REGISTRATION_INTERVAL_MS by default", async () => {
    vi.useFakeTimers();
    const h = harness([], { refreshMs: undefined });
    h.registrar.restart();
    await h.registrar.settled();
    await vi.advanceTimersByTimeAsync(
      COMPUTE_TARGET_REGISTRATION_INTERVAL_MS - 1
    );
    assert.equal(h.sent.length, 1);
    await vi.advanceTimersByTimeAsync(1);
    await h.registrar.settled();

    assert.equal(h.sent.length, 2);
    h.registrar.stop();
  });

  test("a server older than the additive field yields no capabilities, not a failure", async () => {
    const h = harness([{ status: 200, body: okBody() }]);
    h.registrar.restart();
    await h.registrar.settled();

    assert.deepEqual(h.registered, [
      { id: TARGET_ID, capabilities: undefined },
    ]);
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Online);
    h.registrar.stop();
  });

  test("a 409 degrades to gateway_conflict without clearing the session", async () => {
    const h = harness([{ status: 409 }]);
    h.registrar.restart();
    await h.registrar.settled();

    assert.deepEqual(h.registrar.getStatus(), {
      state: CloudSocketState.Degraded,
      error: ComputeTargetRegistrationFailure.GatewayConflict,
    });
    assert.deepEqual(h.unauthorized, []);
    assert.deepEqual(h.refused, [
      {
        failure: ComputeTargetRegistrationFailure.GatewayConflict,
        httpStatus: 409,
      },
    ]);
    h.registrar.stop();
  });

  test("a 401 on the session reports the rejected token", async () => {
    const h = harness([{ status: 401 }]);
    h.registrar.restart();
    await h.registrar.settled();

    assert.deepEqual(h.unauthorized, ["token-1"]);
    assert.deepEqual(h.registrar.getStatus(), {
      state: CloudSocketState.Degraded,
      error: ComputeTargetRegistrationFailure.Unauthorized,
    });
    h.registrar.stop();
  });

  test("a 401 on the API key degrades without touching the session", async () => {
    const h = harness([{ status: 401 }], noSession({ apiKey: API_KEY }));
    h.registrar.restart();
    await h.registrar.settled();

    assert.deepEqual(h.unauthorized, []);
    assert.deepEqual(h.registrar.getStatus(), {
      state: CloudSocketState.Degraded,
      error: ComputeTargetRegistrationFailure.Unauthorized,
    });
    h.registrar.stop();
  });

  test("three consecutive refusals read as the refused handshake and stop registration until restart (ISS-11843)", async () => {
    vi.useFakeTimers();
    const h = harness([
      { status: 200, body: okBody() },
      { status: 403 },
      { status: 403 },
      { status: 403 },
      { status: 200, body: okBody() },
    ]);
    h.registrar.restart();
    await h.registrar.settled();
    await tick(h);
    await tick(h);
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Online);

    await tick(h);
    assert.deepEqual(h.registrar.getStatus(), {
      state: CloudSocketState.Degraded,
      error: CloudSocketError.HandshakeRefused,
      reason: CloudSocketDegradedReason.HandshakeRefused,
    });
    assert.deepEqual(
      h.refused.map((r) => r.failure),
      [
        ComputeTargetRegistrationFailure.Refused,
        ComputeTargetRegistrationFailure.Refused,
        ComputeTargetRegistrationFailure.Refused,
      ]
    );

    await tick(h);
    await tick(h);
    assert.equal(h.sent.length, 4);
    assert.deepEqual(h.registrar.getStatus(), {
      state: CloudSocketState.Degraded,
      error: CloudSocketError.HandshakeRefused,
      reason: CloudSocketDegradedReason.HandshakeRefused,
    });

    h.registrar.restart();
    await h.registrar.settled();
    assert.equal(h.sent.length, 5);
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Online);
    h.registrar.stop();
  });

  for (const [status, failure] of [
    [401, ComputeTargetRegistrationFailure.Unauthorized],
    [409, ComputeTargetRegistrationFailure.GatewayConflict],
  ] as const) {
    test(`re-arming the refused handshake goes idle, then a ${status} on the daemon config publishes ${failure} (ISS-11878)`, async () => {
      vi.useFakeTimers();
      const h = harness([
        { status: 403 },
        { status: 403 },
        { status: 403 },
        { status },
      ]);
      h.registrar.restart();
      await h.registrar.settled();
      await tick(h);
      await tick(h);
      const terminal = {
        state: CloudSocketState.Degraded,
        error: CloudSocketError.HandshakeRefused,
        reason: CloudSocketDegradedReason.HandshakeRefused,
      };
      assert.deepEqual(h.registrar.getStatus(), terminal);
      const before = h.statuses.length;

      h.registrar.restart();
      await h.registrar.settled();

      assert.equal(h.sent.length, 4);
      assert.deepEqual(h.statuses.slice(before), [
        { state: CloudSocketState.Idle },
        { state: CloudSocketState.Degraded, error: failure },
      ]);
      h.registrar.stop();
    });
  }

  test("a timeout or throttle never counts toward the refused handshake", async () => {
    vi.useFakeTimers();
    const h = harness([
      { status: 200, body: okBody() },
      { status: 429 },
      { status: 429 },
      { status: 408 },
      { status: 429 },
    ]);
    h.registrar.restart();
    await h.registrar.settled();
    for (let i = 0; i < 4; i += 1) {
      await tick(h);
    }

    assert.equal(h.sent.length, 5);
    assert.deepEqual(h.refused, []);
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Online);
    h.registrar.stop();
  });

  test("a refusal streak broken by another answer starts over", async () => {
    vi.useFakeTimers();
    const h = harness([
      { status: 403 },
      { status: 403 },
      { status: 503 },
      { status: 403 },
      { status: 403 },
    ]);
    h.registrar.restart();
    await h.registrar.settled();
    for (let i = 0; i < 4; i += 1) {
      await tick(h);
    }

    assert.equal(h.sent.length, 5);
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Idle);
    h.registrar.stop();
  });

  for (const [name, reply] of [
    ["a 503", { status: 503 }],
    ["a network failure", new Error("offline")],
  ] satisfies [string, Reply][]) {
    test(`${name} keeps the last online target`, async () => {
      vi.useFakeTimers();
      const h = harness([{ status: 200, body: okBody() }, reply]);
      h.registrar.restart();
      await h.registrar.settled();
      await vi.advanceTimersByTimeAsync(1000);
      await h.registrar.settled();

      assert.equal(h.sent.length, 2);
      assert.equal(h.registrar.getStatus().state, CloudSocketState.Online);
      h.registrar.stop();
    });
  }

  test("a malformed 200 never reads as online", async () => {
    const h = harness([{ status: 200, body: { success: true, data: {} } }]);
    h.registrar.restart();
    await h.registrar.settled().catch(() => undefined);

    assert.deepEqual(h.registered, []);
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Idle);
    h.registrar.stop();
  });

  test("no session and no API key option registers nothing", async () => {
    const h = harness([], {
      getAccessToken: () => Promise.resolve(null),
    });
    h.registrar.restart();
    await h.registrar.settled();

    assert.equal(h.sent.length, 0);
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Idle);
    h.registrar.stop();
  });

  test("the session Bearer wins, and the API key is never read", async () => {
    const getApiKeyAuth = vi.fn(() =>
      Promise.resolve({ apiKey: API_KEY, popHeaders: POP_HEADERS })
    );
    const h = harness([{ status: 200, body: okBody() }], { getApiKeyAuth });
    h.registrar.restart();
    await h.registrar.settled();

    assert.equal(h.sent[0]?.headers.authorization, "Bearer token-1");
    assert.equal(h.sent[0]?.headers[DESKTOP_POP_SIGNATURE_HEADER], undefined);
    assert.equal(getApiKeyAuth.mock.calls.length, 0);
    h.registrar.stop();
  });

  test("without a session it registers with the stored API key and its PoP headers", async () => {
    const getApiKeyAuth = vi.fn((_request: DesktopPopSigningRequest) =>
      Promise.resolve({ apiKey: API_KEY, popHeaders: POP_HEADERS })
    );
    const h = harness([{ status: 200, body: okBody() }], {
      ...noSession(null),
      getApiKeyAuth,
    });
    h.registrar.restart();
    await h.registrar.settled();

    const signed = getApiKeyAuth.mock.calls[0]?.[0];
    assert.equal(signed?.method, h.sent[0]?.method);
    assert.equal(signed?.pathname, new URL(h.sent[0]?.url ?? "").pathname);
    assert.equal(h.sent[0]?.headers.authorization, `Bearer ${API_KEY}`);
    for (const [name, value] of Object.entries(POP_HEADERS)) {
      assert.equal(h.sent[0]?.headers[name], value);
    }
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Online);
    h.registrar.stop();
  });

  test("a missing API key with no session is idle", async () => {
    const h = harness([], noSession(null, "missing"));
    h.registrar.restart();
    await h.registrar.settled();

    assert.equal(h.sent.length, 0);
    assert.deepEqual(h.registrar.getStatus(), {
      state: CloudSocketState.Idle,
    });
    h.registrar.stop();
  });

  test("an undecryptable stored key degrades with the decryption failure", async () => {
    const h = harness([], noSession(null, "undecryptable"));
    h.registrar.restart();
    await h.registrar.settled();

    assert.equal(h.sent.length, 0);
    assert.deepEqual(h.registrar.getStatus(), {
      state: CloudSocketState.Degraded,
      error: CloudSocketError.DecryptionFailed,
    });
    h.registrar.stop();
  });

  test("no account admission publishes idle and sends nothing", async () => {
    const getAccessToken = vi.fn(() => Promise.resolve("token-1"));
    const h = harness([], {
      getAccountAdmission: () => null,
      getAccessToken,
    });
    h.registrar.restart();
    await h.registrar.settled();

    assert.equal(h.sent.length, 0);
    assert.equal(getAccessToken.mock.calls.length, 0);
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Idle);
    h.registrar.stop();
  });

  test("a reply for an account that has since changed is dropped", async () => {
    let current = admission(1);
    const h = harness([], {
      getAccountAdmission: () => current,
      fetchImpl: () => {
        current = admission(2);
        return Promise.resolve(
          new Response(JSON.stringify(okBody()), { status: 200 })
        );
      },
    });
    h.registrar.restart();
    await h.registrar.settled();

    assert.deepEqual(h.registered, []);
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Idle);
    h.registrar.stop();
  });

  test("a reply from before stop() cannot publish the previous account's target", async () => {
    let release: (response: Response) => void = () => undefined;
    const h = harness([], {
      fetchImpl: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    h.registrar.restart();
    await vi.waitFor(() => assert.notEqual(release.name, ""));
    await Promise.resolve();
    h.registrar.stop();
    release(new Response(JSON.stringify(okBody()), { status: 200 }));
    await h.registrar.settled();

    assert.deepEqual(h.registered, []);
    assert.equal(h.registrar.getStatus().state, CloudSocketState.Idle);
  });
});
