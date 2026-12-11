import assert from "node:assert/strict";
import { AuthOutcome, AuthReason } from "@closedloop-ai/telemetry-contract/app";
import { COMPUTE_TARGET_REGISTRATION_INTERVAL_MS } from "@repo/api/src/types/compute-target-heartbeat";
import ts from "typescript6";
import { afterEach, describe, test, vi } from "vitest";
import {
  DESKTOP_POP_GATEWAY_ID_HEADER,
  DESKTOP_POP_SIGNATURE_HEADER,
  DESKTOP_POP_TIMESTAMP_HEADER,
  type DesktopPopHeaders,
  type DesktopPopSigningRequest,
} from "../src/main/auth/desktop-pop.js";
import type { DesktopAuthFailureEventInput } from "../src/main/cloud/auth-failure-telemetry.js";
import {
  cloudConnectionDroppedError,
  cloudConnectionFailedError,
} from "../src/main/cloud/cloud-connection-failure.js";
import type { CloudSocketStatus } from "../src/main/cloud/cloud-protocol.js";
import type { ComputeTargetRegistrar } from "../src/main/cloud/compute-target-registrar.js";
import {
  createElectronComputeTargetRegistrar,
  type ElectronComputeTargetRegistrarDeps,
  GATEWAY_CONFLICT_DEGRADED_MESSAGE,
} from "../src/main/cloud/electron-compute-target-registrar.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import type { ApiKeyProvenance } from "../src/main/settings/api-key-store.js";
import {
  CloudSocketDegradedReason,
  CloudSocketError,
  CloudSocketState,
} from "../src/shared/cloud-socket-error.js";
import { GATEWAY_PROTOCOL_VERSION } from "../src/shared/contracts.js";
import { parseAppSource } from "./helpers/desktop-application-ast.js";
import { forEachNode, propertyInitializer } from "./helpers/ts-ast.js";

const API_ORIGIN = "https://api.test";
const OTHER_API_ORIGIN = "https://other-api.test";
const REGISTER_URL = `${API_ORIGIN}/compute-targets/register`;
const TARGET_ID = "target-1";
const SESSION_TOKEN = "session-token";
const API_KEY = "stored-api-key";
const GATEWAY_ID = "gateway-1";
const POP_HEADERS: DesktopPopHeaders = {
  [DESKTOP_POP_GATEWAY_ID_HEADER]: GATEWAY_ID,
  [DESKTOP_POP_TIMESTAMP_HEADER]: "1800000000",
  [DESKTOP_POP_SIGNATURE_HEADER]: "signature",
};

type Sent = { url: string; headers: Record<string, string>; body: unknown };
type Reply = number | Error;

type Fixture = {
  sent: Sent[];
  signed: DesktopPopSigningRequest[];
  statuses: CloudSocketStatus[];
  authFailures: DesktopAuthFailureEventInput[];
  popUnavailable: [string, string][];
  lost: string[];
  apiKeyReads: () => number;
  registrar: ComputeTargetRegistrar;
  register: () => Promise<void>;
};

function fixture(
  options: {
    accessTokenIssuedBy?: (origin: string) => Promise<string | null>;
    apiOrigin?: () => string;
    apiKey?: string | null;
    diagnostic?: "available" | "missing" | "undecryptable";
    provenance?: ApiKeyProvenance | null;
    signs?: boolean;
    gatewayId?: string | null;
    replies?: Reply[];
  } = {}
): Fixture {
  const sent: Sent[] = [];
  const signed: DesktopPopSigningRequest[] = [];
  const statuses: CloudSocketStatus[] = [];
  const authFailures: DesktopAuthFailureEventInput[] = [];
  const popUnavailable: [string, string][] = [];
  const lost: string[] = [];
  const replies = [...(options.replies ?? [])];
  let apiKeyReads = 0;
  const deps: ElectronComputeTargetRegistrarDeps = {
    getAccessTokenIssuedBy:
      options.accessTokenIssuedBy ?? (() => Promise.resolve(SESSION_TOKEN)),
    onUnauthorized: () => undefined,
    getApiOrigin: options.apiOrigin ?? (() => API_ORIGIN),
    getAccountAdmission: () => ({
      userId: "user-1",
      organizationId: "org-1",
      generation: 1,
    }),
    apiKeyStore: {
      getApiKey: () => {
        apiKeyReads += 1;
        return options.apiKey === undefined ? API_KEY : options.apiKey;
      },
      getApiKeyDiagnostic: () => options.diagnostic ?? "available",
      getApiKeyProvenance: () =>
        options.provenance === undefined
          ? "DESKTOP_MANAGED"
          : options.provenance,
    },
    signDesktopRequest: (request) => {
      signed.push(request);
      return options.signs === false ? null : POP_HEADERS;
    },
    onDesktopPopUnavailable: (surface, reason) =>
      popUnavailable.push([surface, reason]),
    getGatewayId: () =>
      options.gatewayId === undefined ? GATEWAY_ID : options.gatewayId,
    machineName: "machine-1",
    pluginVersion: "1.2.3",
    desktopClientVersion: "0.17.500",
    reportAuthFailure: (input) => authFailures.push(input),
    onRegistered: () => undefined,
    onStatusChange: (status) => statuses.push(status),
    onConnectionLost: (reason) => lost.push(reason),
    fetchImpl: ((url: URL, init: RequestInit) => {
      sent.push({
        url: String(url),
        headers: init.headers as Record<string, string>,
        body: JSON.parse(String(init.body)),
      });
      const reply = replies.shift() ?? 200;
      if (reply instanceof Error) {
        return Promise.reject(reply);
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({ success: true, data: { id: TARGET_ID } }),
          { status: reply }
        )
      );
    }) as typeof fetch,
  };
  const registrar = createElectronComputeTargetRegistrar(deps);
  return {
    sent,
    signed,
    statuses,
    authFailures,
    popUnavailable,
    lost,
    registrar,
    apiKeyReads: () => apiKeyReads,
    register: async () => {
      registrar.restart();
      await registrar.settled();
      registrar.stop();
    },
  };
}

async function start(f: Fixture): Promise<() => Promise<void>> {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  f.registrar.restart();
  await f.registrar.settled();
  return async () => {
    await vi.advanceTimersByTimeAsync(COMPUTE_TARGET_REGISTRATION_INTERVAL_MS);
    await f.registrar.settled();
  };
}

const ONLINE: CloudSocketStatus = {
  state: CloudSocketState.Online,
  targetId: TARGET_ID,
  mintingApiOrigin: API_ORIGIN,
};

afterEach(() => {
  vi.useRealTimers();
  gatewayLog.clear();
});

describe("the Electron registration credential", () => {
  test("the session Bearer wins, and the stored API key is never read", async () => {
    const f = fixture();

    await f.register();

    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0]?.url, REGISTER_URL);
    assert.equal(f.sent[0]?.headers.authorization, `Bearer ${SESSION_TOKEN}`);
    assert.equal(f.apiKeyReads(), 0);
    assert.deepEqual(f.signed, []);
  });

  test("without a session it sends the stored key with PoP signed over the register request", async () => {
    const f = fixture({ accessTokenIssuedBy: () => Promise.resolve(null) });

    await f.register();

    assert.deepEqual(f.signed, [
      { method: "POST", pathname: "/compute-targets/register" },
    ]);
    assert.equal(f.sent[0]?.headers.authorization, `Bearer ${API_KEY}`);
    assert.equal(
      f.sent[0]?.headers[DESKTOP_POP_SIGNATURE_HEADER],
      POP_HEADERS[DESKTOP_POP_SIGNATURE_HEADER]
    );
  });

  test("a session read that throws falls back to the stored key", async () => {
    const f = fixture({
      accessTokenIssuedBy: () => Promise.reject(new Error("keychain locked")),
    });

    await f.register();

    assert.equal(f.sent[0]?.headers.authorization, `Bearer ${API_KEY}`);
  });

  test("a user-created key is sent bearer-only, unsigned", async () => {
    const f = fixture({
      accessTokenIssuedBy: () => Promise.resolve(null),
      provenance: "USER_CREATED",
    });

    await f.register();

    assert.deepEqual(f.signed, []);
    assert.equal(f.sent[0]?.headers[DESKTOP_POP_SIGNATURE_HEADER], undefined);
    assert.equal(f.sent[0]?.headers.authorization, `Bearer ${API_KEY}`);
  });

  test("a managed key whose signing fails registers bearer-only and reports PoP unavailable", async () => {
    const f = fixture({
      accessTokenIssuedBy: () => Promise.resolve(null),
      signs: false,
    });

    await f.register();

    assert.equal(f.sent[0]?.headers.authorization, `Bearer ${API_KEY}`);
    assert.equal(f.sent[0]?.headers[DESKTOP_POP_SIGNATURE_HEADER], undefined);
    assert.deepEqual(f.popUnavailable, [
      ["/compute-targets/register", "sign_failed_or_null"],
    ]);
  });
});

describe("the Electron registration body", () => {
  test("names the machine, its versions, and the upgrade-capable gateway", async () => {
    const f = fixture();

    await f.register();

    assert.deepEqual(f.sent[0]?.body, {
      machineName: "machine-1",
      platform: process.platform,
      capabilities: {
        desktopClientVersion: "0.17.500",
        gatewayProtocolVersion: GATEWAY_PROTOCOL_VERSION,
      },
      pluginVersion: "1.2.3",
      gatewayId: GATEWAY_ID,
      supportedOperations: [],
    });
  });

  test("sends a null gateway id when no upgrade-capable one resolves, so the cloud clears a stale one (ISS-12032)", async () => {
    const f = fixture({ gatewayId: null });

    await f.register();

    const body = f.sent[0]?.body as Record<string, unknown> | undefined;
    assert.ok(body && Object.hasOwn(body, "gatewayId"));
    assert.equal(body.gatewayId, null);
  });
});

describe("ISS-6334: an unreadable stored key", () => {
  test("degrades with DecryptionFailed and reports CredentialUnreadable", async () => {
    const f = fixture({
      accessTokenIssuedBy: () => Promise.resolve(null),
      apiKey: null,
      diagnostic: "undecryptable",
    });

    await f.register();

    assert.ok(
      f.statuses.some(
        (status) =>
          status.state === CloudSocketState.Degraded &&
          status.error === CloudSocketError.DecryptionFailed
      )
    );
    assert.deepEqual(f.authFailures, [
      {
        outcome: AuthOutcome.PairingRejected,
        reason: AuthReason.CredentialUnreadable,
      },
    ]);
    assert.equal(f.sent.length, 0);
  });

  test("a merely missing key is idle and reports nothing", async () => {
    const f = fixture({
      accessTokenIssuedBy: () => Promise.resolve(null),
      apiKey: null,
      diagnostic: "missing",
    });

    await f.register();

    assert.deepEqual(f.authFailures, []);
    assert.ok(
      f.statuses.every((status) => status.state === CloudSocketState.Idle)
    );
  });
});

describe("ISS-12222: the session Bearer goes only to the origin that minted it", () => {
  test("after another API profile applies, the old origin's token is not sent and the stored key is", async () => {
    let apiOrigin = API_ORIGIN;
    const f = fixture({
      apiOrigin: () => apiOrigin,
      accessTokenIssuedBy: (origin) =>
        Promise.resolve(origin === API_ORIGIN ? SESSION_TOKEN : null),
    });

    await f.register();
    apiOrigin = OTHER_API_ORIGIN;
    await f.register();

    assert.deepEqual(
      f.sent.map((sent) => [sent.url, sent.headers.authorization]),
      [
        [REGISTER_URL, `Bearer ${SESSION_TOKEN}`],
        [`${OTHER_API_ORIGIN}/compute-targets/register`, `Bearer ${API_KEY}`],
      ]
    );
  });

  test("app.ts reads the token through the session manager's origin check", () => {
    let registrarOptions: ts.Node | undefined;
    forEachNode(parseAppSource(), (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "createDesktopRegistration"
      ) {
        registrarOptions = node.arguments[0];
      }
    });
    assert.ok(registrarOptions, "app.ts must build the Electron registrar");
    const tokenSource = propertyInitializer(
      registrarOptions,
      "getAccessTokenIssuedBy"
    );
    assert.ok(
      tokenSource,
      "the registrar must be given getAccessTokenIssuedBy"
    );
    const calledMembers: string[] = [];
    forEachNode(tokenSource, (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression)
      ) {
        calledMembers.push(node.expression.name.text);
      }
    });
    assert.deepEqual(calledMembers, ["getAccessTokenIssuedBy"]);
  });
});

describe("a transport failure reports what the relay socket's drop did", () => {
  test("the first failed heartbeat after online degrades and loses the connection, and the next success recovers", async () => {
    const f = fixture({ replies: [200, 503, 503, 503, 200] });
    const tick = await start(f);

    await tick();
    assert.deepEqual(f.statuses.at(-1), {
      state: CloudSocketState.Degraded,
      error: cloudConnectionDroppedError("503"),
    });
    assert.deepEqual(f.lost, [cloudConnectionDroppedError("503")]);

    await tick();
    await tick();
    await tick();
    f.registrar.stop();

    assert.deepEqual(f.statuses, [
      ONLINE,
      {
        state: CloudSocketState.Degraded,
        error: cloudConnectionDroppedError("503"),
      },
      {
        state: CloudSocketState.Degraded,
        error: cloudConnectionFailedError("503"),
      },
      ONLINE,
      { state: CloudSocketState.Idle },
    ]);
    assert.equal(f.lost.length, 1);
  });

  test("a fetch that rejects names its error", async () => {
    const f = fixture({ replies: [200, new Error("fetch failed")] });
    const tick = await start(f);

    await tick();
    f.registrar.stop();

    assert.deepEqual(f.lost, [cloudConnectionDroppedError("fetch failed")]);
  });

  test("a client that was never online fails to connect and loses nothing", async () => {
    const f = fixture({ replies: [429] });

    await f.register();

    assert.deepEqual(f.statuses[0], {
      state: CloudSocketState.Degraded,
      error: cloudConnectionFailedError("429"),
    });
    assert.deepEqual(f.lost, []);
  });
});

describe("a status repeated by a heartbeat is published once", () => {
  test("an undecryptable key reports CredentialUnreadable once across two heartbeats", async () => {
    const f = fixture({
      accessTokenIssuedBy: () => Promise.resolve(null),
      apiKey: null,
      diagnostic: "undecryptable",
    });
    const tick = await start(f);

    await tick();
    f.registrar.stop();

    assert.equal(f.authFailures.length, 1);
    assert.deepEqual(f.statuses, [
      {
        state: CloudSocketState.Degraded,
        error: CloudSocketError.DecryptionFailed,
      },
      { state: CloudSocketState.Idle },
    ]);
  });

  test("an unauthorized registration publishes once across two heartbeats", async () => {
    const f = fixture({ replies: [401, 401] });
    const tick = await start(f);

    await tick();
    f.registrar.stop();

    assert.equal(f.sent.length, 2);
    assert.equal(
      f.statuses.filter((status) => status.state === CloudSocketState.Degraded)
        .length,
      1
    );
  });
});

describe("ISS-6334: a refused API key reports the relay's rejected credential", () => {
  const RELAY_REJECTED_CREDENTIAL: DesktopAuthFailureEventInput = {
    outcome: AuthOutcome.PairingRejected,
    reason: AuthReason.RelayRejectedCredential,
  };

  test("an API-key 401 reports once across two heartbeats", async () => {
    const f = fixture({
      accessTokenIssuedBy: () => Promise.resolve(null),
      replies: [401, 401],
    });
    const tick = await start(f);

    await tick();
    f.registrar.stop();

    assert.equal(f.sent.length, 2);
    assert.equal(f.sent[0]?.headers.authorization, `Bearer ${API_KEY}`);
    assert.deepEqual(f.authFailures, [RELAY_REJECTED_CREDENTIAL]);
  });

  test("a session-token 401 reports nothing", async () => {
    const f = fixture({ replies: [401, 401] });
    const tick = await start(f);

    await tick();
    f.registrar.stop();

    assert.equal(f.sent.length, 2);
    assert.deepEqual(f.authFailures, []);
  });

  test("an API-key 401 after a session-token 401 still reports", async () => {
    let token: string | null = SESSION_TOKEN;
    const f = fixture({
      accessTokenIssuedBy: () => Promise.resolve(token),
      replies: [401, 401],
    });
    const tick = await start(f);
    token = null;

    await tick();
    f.registrar.stop();

    assert.equal(f.sent[1]?.headers.authorization, `Bearer ${API_KEY}`);
    assert.deepEqual(f.authFailures, [RELAY_REJECTED_CREDENTIAL]);
  });

  test("a key refused again after the cloud accepted it reports again", async () => {
    const f = fixture({
      accessTokenIssuedBy: () => Promise.resolve(null),
      replies: [401, 200, 401],
    });
    const tick = await start(f);

    await tick();
    await tick();
    f.registrar.stop();

    assert.deepEqual(f.authFailures, [
      RELAY_REJECTED_CREDENTIAL,
      RELAY_REJECTED_CREDENTIAL,
    ]);
  });
});

describe("ISS-11843: a gateway conflict reads as the socket's refused handshake", () => {
  test("a 409 after re-arming the refused handshake publishes the conflict and restarts the streak (ISS-11878)", async () => {
    const f = fixture({ replies: [409, 409, 409, 409] });
    const tick = await start(f);
    await tick();
    await tick();
    const before = f.statuses.length;

    f.registrar.restart();
    await f.registrar.settled();
    f.registrar.stop();

    assert.equal(f.sent.length, 4);
    assert.deepEqual(f.statuses.slice(before - 1), [
      {
        state: CloudSocketState.Degraded,
        error: CloudSocketError.HandshakeRefused,
        reason: CloudSocketDegradedReason.HandshakeRefused,
      },
      { state: CloudSocketState.Idle },
      {
        state: CloudSocketState.Degraded,
        error: GATEWAY_CONFLICT_DEGRADED_MESSAGE,
      },
      { state: CloudSocketState.Idle },
    ]);
  });

  test("three 409s publish the conflict, then the refused handshake, and registration stops", async () => {
    const f = fixture({ replies: [409, 409, 409, 200] });
    const tick = await start(f);

    await tick();
    assert.deepEqual(f.statuses, [
      {
        state: CloudSocketState.Degraded,
        error: GATEWAY_CONFLICT_DEGRADED_MESSAGE,
      },
    ]);

    await tick();
    await tick();
    f.registrar.stop();

    assert.equal(f.sent.length, 3);
    assert.deepEqual(f.statuses.slice(1), [
      {
        state: CloudSocketState.Degraded,
        error: CloudSocketError.HandshakeRefused,
        reason: CloudSocketDegradedReason.HandshakeRefused,
      },
      { state: CloudSocketState.Idle },
    ]);
    assert.deepEqual(
      f.authFailures,
      Array.from({ length: 3 }, () => ({
        outcome: AuthOutcome.PairingRejected,
        reason: AuthReason.NoRejectionReason,
      }))
    );
  });
});
