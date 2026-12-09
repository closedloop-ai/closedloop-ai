import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  AppTelemetrySchema,
  AuthOutcome,
  AuthReason,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { TelemetryEmitMetadataKey } from "@closedloop-ai/telemetry-contract/emit";
import { TelemetrySchemaName } from "@closedloop-ai/telemetry-contract/schema-name";
import { metrics, trace } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import { KeylessTelemetrySignal } from "@repo/shared-platform/keyless-telemetry";
import {
  asOtlpRecordArray,
  decodeOtlpAttributes,
} from "@repo/shared-platform/otlp/decode-utilities";
import {
  getOtlpRequestType,
  OtlpExportKind,
} from "@repo/shared-platform/otlp/proto-descriptor";
import ts from "typescript6";
import { afterEach, describe, test } from "vitest";
import {
  AUTH_FAILURE_DEDUPE_WINDOW_MS,
  authReasonForSessionRequestError,
  buildAuthFailureRecord,
  createAuthFailureTelemetry,
  type DesktopAuthFailureEventInput,
} from "../src/main/cloud/auth-failure-telemetry.js";
import type { CloudSocketStatus } from "../src/main/cloud/cloud-protocol.js";
import type { DesktopTelemetryLaneEvent } from "../src/main/cloud/desktop-telemetry-http-client.js";
import {
  createElectronComputeTargetRegistrar,
  GATEWAY_CONFLICT_DEGRADED_MESSAGE,
} from "../src/main/cloud/electron-compute-target-registrar.js";
import { createObservabilityLaneRouter } from "../src/main/cloud/observability-lane-router.js";
import { DesktopSessionRequestError } from "../src/main/session/desktop-session-client.js";
import {
  type DesktopTelemetryTransport,
  type KeylessTelemetryTransportDiagnostics,
  totalDroppedExports,
} from "../src/main/telemetry/api-otlp-telemetry-transport.js";
import {
  createDesktopOtelRuntime,
  type DesktopOtelRuntime,
} from "../src/main/telemetry/app-otel-runtime.js";
import { DesktopAuthStatus } from "../src/shared/contracts.js";
import {
  createLoopbackStub,
  createManager,
  createStubClient,
  installTempRoot,
  storedRecord,
} from "./helpers/desktop-session-manager-fixtures.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

installTempRoot();

const REGISTRATION_API_KEY = "sk_live_pairing_secret_do_not_ship";
const REPORT_AUTH_FAILURE_OPTION = "reportAuthFailure";
const DELIVERY_COUNTERS_OPTION = "getDeliveryCounters";

let activeRuntime: DesktopOtelRuntime | null = null;

afterEach(async () => {
  await activeRuntime?.shutdown();
  activeRuntime = null;
  trace.disable();
  metrics.disable();
  logs.disable();
});

type StubTransport = DesktopTelemetryTransport & {
  shipments: Array<{ signal: KeylessTelemetrySignal; body: Uint8Array }>;
};

function createStubTransport(): StubTransport {
  const shipments: Array<{
    signal: KeylessTelemetrySignal;
    body: Uint8Array;
  }> = [];
  return {
    shipments,
    start() {},
    stop() {},
    flush() {
      return Promise.resolve();
    },
    export(signal, body) {
      shipments.push({ signal, body: Uint8Array.from(body) });
      return Promise.resolve(true);
    },
  };
}

async function startRelayRuntime(): Promise<{
  runtime: DesktopOtelRuntime;
  transport: StubTransport;
}> {
  const transport = createStubTransport();
  const runtime = createDesktopOtelRuntime({
    appVersion: "9.9.9",
    env: { CLOSEDLOOP_DEPLOYMENT_ENVIRONMENT_NAME: "desktop-prod" },
    getAppInstallationId: () => "install_auth_failure",
    isPackaged: false,
    telemetryTransport: transport,
  });
  activeRuntime = runtime;
  await runtime.start();
  return { runtime, transport };
}

function decodeRelayAuthRecords(
  transport: StubTransport
): Record<string, unknown>[] {
  const logRequestType = getOtlpRequestType(OtlpExportKind.Logs);
  const decoded: Record<string, unknown>[] = [];
  for (const shipment of transport.shipments) {
    if (shipment.signal !== KeylessTelemetrySignal.Logs) {
      continue;
    }
    const request = logRequestType.toObject(
      logRequestType.decode(shipment.body),
      { bytes: String, longs: String }
    ) as { resourceLogs?: unknown };
    for (const resourceLog of asOtlpRecordArray(request.resourceLogs)) {
      for (const scopeLog of asOtlpRecordArray(resourceLog.scopeLogs)) {
        for (const record of asOtlpRecordArray(scopeLog.logRecords)) {
          const attributes = decodeOtlpAttributes(
            asOtlpRecordArray(record.attributes)
          );
          if (attributes[TelemetryAttribute.AuthOutcome] === undefined) {
            continue;
          }
          decoded.push(attributes);
        }
      }
    }
  }
  return decoded;
}

function shippedBytesAsText(transport: StubTransport): string {
  return transport.shipments
    .map((shipment) => Buffer.from(shipment.body).toString("latin1"))
    .join("\u0000");
}

function degradedLaneEvent(): DesktopTelemetryLaneEvent {
  return {
    severity: "warn",
    category: "connection.degraded",
    message: "pairing rejected",
    schemaVersion: "1",
  };
}

describe("ISS-6334: a pairing failure is visible without auth", () => {
  test("the rejection ships over the unauthenticated relay pipe", async () => {
    const { runtime, transport } = await startRelayRuntime();
    const telemetry = createAuthFailureTelemetry({
      emit: (input) => runtime.emitAuthFailureEvent(input),
    });

    const { registerCount, statuses } = await refusedRegistration(
      (input) => telemetry.report(input),
      409
    );

    assert.equal(registerCount, 1, "no register POST was sent");

    assert.deepEqual(statuses.at(0), {
      state: "degraded",
      error: GATEWAY_CONFLICT_DEGRADED_MESSAGE,
    });

    await runtime.shutdown();
    activeRuntime = null;

    assert.deepEqual(decodeRelayAuthRecords(transport), [
      {
        [TelemetryAttribute.AuthOutcome]: AuthOutcome.PairingRejected,
        [TelemetryAttribute.AuthReason]: AuthReason.NoRejectionReason,
        [TelemetryEmitMetadataKey.SchemaName]: TelemetrySchemaName.App,
      },
    ]);
    for (const forbidden of [REGISTRATION_API_KEY, "sk_live"]) {
      assert.ok(
        !shippedBytesAsText(transport).includes(forbidden),
        `the shipped telemetry body leaked ${forbidden}`
      );
    }
  });

  test("the authenticated telemetry lane carries nothing in that same state", () => {
    const requests: string[] = [];
    const router = createObservabilityLaneRouter({
      getIdentity: () => ({ userId: "user-1", organizationId: "org-1" }),
      getAppVersion: () => "0.17.482",
      fetch: ((input: unknown) => {
        requests.push(String(input));
        return Promise.resolve(new Response(null, { status: 200 }));
      }) as unknown as typeof fetch,
      getAccessToken: () => Promise.resolve("access-token"),
      getApiOrigin: () => "https://api.closedloop.test",
      getPluginVersion: () => "1.0.0-test",
      onUnauthorized: () => undefined,
      isHttpReady: () => false,
      getComputeTargetId: () => null,
      getRetainedComputeTargetId: () => null,
      getAuthStatus: () => DesktopAuthStatus.SignedOut,
      getNodeUuid: () => "1f2e3d4c-5b6a-4788-99aa-bbccddeeff00",
      isSinglePlayerInstall: () => false,
      isPreAuthSendEnabled: () => true,
    });

    router.sendTelemetry(degradedLaneEvent());

    assert.deepEqual(requests, []);
  });
});

describe("ISS-6334: a rejected access token and a failed refresh report too", () => {
  test("a 401 on the authenticated write lane reports before the token is dropped", async () => {
    const reported: DesktopAuthFailureEventInput[] = [];
    const sequence: string[] = [];
    let invalidated = 0;
    const router = createObservabilityLaneRouter({
      getIdentity: () => ({ userId: "user-1", organizationId: "org-1" }),
      getAppVersion: () => "0.17.482",
      fetch: (() =>
        Promise.resolve(
          new Response(null, { status: 401 })
        )) as unknown as typeof fetch,
      getAccessToken: () => Promise.resolve("stale-access-token"),
      getApiOrigin: () => "https://api.closedloop.test",
      getPluginVersion: () => "1.0.0-test",
      onUnauthorized: () => {
        invalidated += 1;
        sequence.push("invalidate");
      },
      reportAuthFailure: (input) => {
        reported.push(input);
        sequence.push("report");
      },
      isHttpReady: () => true,
      getComputeTargetId: () => "compute-target-1",
      getRetainedComputeTargetId: () => "compute-target-1",
      getAuthStatus: () => DesktopAuthStatus.Authenticated,
      getNodeUuid: () => "1f2e3d4c-5b6a-4788-99aa-bbccddeeff00",
      isSinglePlayerInstall: () => false,
      isPreAuthSendEnabled: () => true,
    });

    router.sendTelemetry(degradedLaneEvent());
    await router.flushTelemetry({ timeoutMs: 1000 });

    assert.deepEqual(reported, [
      {
        outcome: AuthOutcome.TokenRejected,
        reason: AuthReason.AccessTokenRejected,
      },
    ]);
    assert.equal(invalidated, 1);
    assert.deepEqual(sequence, ["report", "invalidate"]);
  });

  test("a retryable refresh failure reports even though it never clears the session", async () => {
    const reported: DesktopAuthFailureEventInput[] = [];
    const stub = createStubClient();
    stub.setRefresh({ ok: false, error: "network", retryable: true });
    const { manager, store } = createManager({
      stub,
      reportAuthFailure: (input) => reported.push(input),
    });
    store.setSession(storedRecord());

    await manager.restore();

    assert.equal(stub.calls.refresh, 1, "no refresh was actually attempted");
    assert.deepEqual(reported, [
      {
        outcome: AuthOutcome.TokenRefreshFailed,
        reason: AuthReason.NetworkUnreachable,
      },
    ]);
  });

  test("all three outcomes reach the relay pipe as distinct decoded records", async () => {
    const { runtime, transport } = await startRelayRuntime();
    const telemetry = createAuthFailureTelemetry({
      emit: (input) => runtime.emitAuthFailureEvent(input),
    });
    const report = (input: DesktopAuthFailureEventInput) =>
      telemetry.report(input);

    await refusedRegistration(report, 409);

    const router = createObservabilityLaneRouter({
      getIdentity: () => ({ userId: "user-1", organizationId: "org-1" }),
      getAppVersion: () => "0.17.482",
      fetch: (() =>
        Promise.resolve(
          new Response(null, { status: 401 })
        )) as unknown as typeof fetch,
      getAccessToken: () => Promise.resolve("stale-access-token"),
      getApiOrigin: () => "https://api.closedloop.test",
      getPluginVersion: () => "1.0.0-test",
      onUnauthorized: () => undefined,
      reportAuthFailure: report,
      isHttpReady: () => true,
      getComputeTargetId: () => "compute-target-1",
      getRetainedComputeTargetId: () => "compute-target-1",
      getAuthStatus: () => DesktopAuthStatus.Authenticated,
      getNodeUuid: () => "1f2e3d4c-5b6a-4788-99aa-bbccddeeff00",
      isSinglePlayerInstall: () => false,
      isPreAuthSendEnabled: () => true,
    });
    router.sendTelemetry(degradedLaneEvent());
    await router.flushTelemetry({ timeoutMs: 1000 });

    const stub = createStubClient();
    stub.setRefresh({ ok: false, error: "network", retryable: true });
    const { manager, store } = createManager({
      stub,
      storeName: "dsm-all-outcomes",
      reportAuthFailure: report,
    });
    store.setSession(storedRecord());
    await manager.restore();

    await runtime.flush();

    const decoded = decodeRelayAuthRecords(transport);
    assert.deepEqual(
      decoded,
      [
        {
          [TelemetryAttribute.AuthOutcome]: AuthOutcome.PairingRejected,
          [TelemetryAttribute.AuthReason]: AuthReason.NoRejectionReason,
          [TelemetryEmitMetadataKey.SchemaName]: TelemetrySchemaName.App,
        },
        {
          [TelemetryAttribute.AuthOutcome]: AuthOutcome.TokenRejected,
          [TelemetryAttribute.AuthReason]: AuthReason.AccessTokenRejected,
          [TelemetryEmitMetadataKey.SchemaName]: TelemetrySchemaName.App,
        },
        {
          [TelemetryAttribute.AuthOutcome]: AuthOutcome.TokenRefreshFailed,
          [TelemetryAttribute.AuthReason]: AuthReason.NetworkUnreachable,
          [TelemetryEmitMetadataKey.SchemaName]: TelemetrySchemaName.App,
        },
      ],
      "each outcome must serialize and ship on its own, not just reach a spy"
    );
    assert.ok(!shippedBytesAsText(transport).includes(REGISTRATION_API_KEY));
  });
});

describe("ISS-6334: the emitted reason set is closed", () => {
  test("every session-endpoint error maps into the closed reason set", () => {
    const closed = new Set<string>(Object.values(AuthReason));
    for (const error of Object.values(DesktopSessionRequestError)) {
      assert.ok(
        closed.has(authReasonForSessionRequestError(error)),
        `${error} escaped the closed auth.reason set`
      );
    }
    assert.equal(
      authReasonForSessionRequestError(
        DesktopSessionRequestError.PopUnavailable
      ),
      AuthReason.PopUnavailable
    );
    assert.equal(
      authReasonForSessionRequestError(DesktopSessionRequestError.Invalid),
      AuthReason.CredentialInvalid
    );
  });

  test("a prototype-borne key returns Unknown, not a Function", () => {
    assert.equal(
      authReasonForSessionRequestError(
        "constructor" as DesktopSessionRequestError
      ),
      AuthReason.Unknown
    );
  });

  test("the record carries the two enum attributes and nothing else", () => {
    const record = buildAuthFailureRecord({
      outcome: AuthOutcome.TokenRefreshFailed,
      reason: AuthReason.PopRejected,
    });
    assert.deepEqual(Object.keys(record.attributes).sort(), [
      TelemetryAttribute.AuthOutcome,
      TelemetryAttribute.AuthReason,
    ]);
  });

  test("the strict boundary round-trips every pair and rejects free text", () => {
    for (const outcome of Object.values(AuthOutcome)) {
      for (const reason of Object.values(AuthReason)) {
        const { attributes } = buildAuthFailureRecord({ outcome, reason });
        assert.deepEqual(AppTelemetrySchema.parse(attributes), attributes);
      }
    }
    assert.equal(
      AppTelemetrySchema.safeParse({
        [TelemetryAttribute.AuthReason]: "Error: connect ECONNREFUSED 10.0.0.1",
      }).success,
      false
    );
    assert.equal(
      AppTelemetrySchema.safeParse({
        [TelemetryAttribute.AuthOutcome]: AuthOutcome.PairingRejected,
        "auth.access_token": "sk_live_leak",
      }).success,
      false
    );
  });
});

describe("ISS-6334: the emit volume is bounded", () => {
  test("a tight retry loop emits once, a changed reason still gets through", () => {
    let clock = 1000;
    const emitted: DesktopAuthFailureEventInput[] = [];
    const telemetry = createAuthFailureTelemetry({
      emit: (input) => {
        emitted.push(input);
        return true;
      },
      now: () => clock,
    });
    const pairingRejected: DesktopAuthFailureEventInput = {
      outcome: AuthOutcome.PairingRejected,
      reason: AuthReason.CloudInternalError,
    };

    for (let attempt = 0; attempt < 200; attempt += 1) {
      clock += 50;
      telemetry.report(pairingRejected);
    }
    assert.deepEqual(emitted, [pairingRejected]);

    const changed: DesktopAuthFailureEventInput = {
      outcome: AuthOutcome.PairingRejected,
      reason: AuthReason.OnlineStateUpdateFailed,
    };
    telemetry.report(changed);
    assert.deepEqual(emitted, [pairingRejected, changed]);

    clock += AUTH_FAILURE_DEDUPE_WINDOW_MS;
    telemetry.report(pairingRejected);
    assert.deepEqual(emitted, [pairingRejected, changed, pairingRejected]);
  });

  test("the dedupe key space is the closed enum product, so it cannot grow", () => {
    let clock = 1000;
    const emitted: DesktopAuthFailureEventInput[] = [];
    const telemetry = createAuthFailureTelemetry({
      emit: (input) => {
        emitted.push(input);
        return true;
      },
      now: () => clock,
    });

    const outcomes = Object.values(AuthOutcome);
    const reasons = Object.values(AuthReason);
    for (let round = 0; round < 3; round += 1) {
      for (const outcome of outcomes) {
        for (const reason of reasons) {
          clock += 1;
          telemetry.report({ outcome, reason });
        }
      }
    }

    assert.equal(emitted.length, outcomes.length * reasons.length);
  });
});

describe("ISS-6334: a gateway conflict and a failed first sign-in report", () => {
  test("a registration the cloud refuses with a gateway conflict reports", async () => {
    const reported: DesktopAuthFailureEventInput[] = [];

    await refusedRegistration((input) => reported.push(input), 409);

    assert.deepEqual(reported, [
      {
        outcome: AuthOutcome.PairingRejected,
        reason: AuthReason.NoRejectionReason,
      },
    ]);
  });

  test("an ordinary transport failure reports nothing", async () => {
    const reported: DesktopAuthFailureEventInput[] = [];

    const { registerCount } = await refusedRegistration(
      (input) => reported.push(input),
      503
    );

    assert.equal(registerCount, 1);
    assert.deepEqual(reported, []);
  });

  test("a failed first sign-in exchange reports its typed reason", async () => {
    const reported: DesktopAuthFailureEventInput[] = [];
    const loopback = createLoopbackStub();
    loopback.state.redeemResult = {
      ok: false,
      error: DesktopSessionRequestError.OrgRequired,
      retryable: false,
    };
    const { manager, store } = createManager({
      browserSignIn: loopback.deps,
      storeName: "dsm-auth-failure-signin",
      reportAuthFailure: (input) => reported.push(input),
    });

    const result = await manager.beginBrowserSignIn();

    assert.deepEqual(result, { ok: false, reason: "exchange_failed" });
    assert.equal(store.hasSession(), false);
    assert.deepEqual(reported, [
      {
        outcome: AuthOutcome.SignInExchangeFailed,
        reason: AuthReason.OrgRequired,
      },
    ]);
  });
});

describe("ISS-6334: a dropped emit does not spend the dedupe window", () => {
  test("a report the runtime discarded is retried on the next attempt", () => {
    let clock = 1000;
    let runtimeStarted = false;
    const emitted: DesktopAuthFailureEventInput[] = [];
    const telemetry = createAuthFailureTelemetry({
      emit: (input) => {
        if (!runtimeStarted) {
          return false;
        }
        emitted.push(input);
        return true;
      },
      now: () => clock,
    });
    const pairingRejected: DesktopAuthFailureEventInput = {
      outcome: AuthOutcome.PairingRejected,
      reason: AuthReason.RelayRejectedCredential,
    };

    telemetry.report(pairingRejected);
    assert.deepEqual(emitted, []);

    runtimeStarted = true;
    clock += 1000;
    telemetry.report(pairingRejected);
    assert.deepEqual(emitted, [pairingRejected]);
  });

  test("a backwards clock correction does not suppress the next report", () => {
    let clock = 10 * AUTH_FAILURE_DEDUPE_WINDOW_MS;
    const emitted: DesktopAuthFailureEventInput[] = [];
    const telemetry = createAuthFailureTelemetry({
      emit: (input) => {
        emitted.push(input);
        return true;
      },
      now: () => clock,
    });
    const refreshFailed: DesktopAuthFailureEventInput = {
      outcome: AuthOutcome.TokenRefreshFailed,
      reason: AuthReason.NetworkUnreachable,
    };

    telemetry.report(refreshFailed);
    clock -= 60 * 60_000;
    telemetry.report(refreshFailed);

    assert.deepEqual(emitted, [refreshFailed, refreshFailed]);
  });

  test("a relay that refused the export lets the next report through, in-window", () => {
    let clock = 1000;
    const delivery = { sent: 4, dropped: 2 };
    const emitted: DesktopAuthFailureEventInput[] = [];
    const telemetry = createAuthFailureTelemetry({
      emit: (input) => {
        emitted.push(input);
        return true;
      },
      getDeliveryCounters: () => ({ ...delivery }),
      now: () => clock,
    });
    const pairingRejected: DesktopAuthFailureEventInput = {
      outcome: AuthOutcome.PairingRejected,
      reason: AuthReason.RelayRejectedCredential,
    };

    telemetry.report(pairingRejected);
    assert.deepEqual(emitted, [pairingRejected]);

    delivery.dropped += 1;
    clock += 6000;
    telemetry.report(pairingRejected);
    assert.deepEqual(
      emitted,
      [pairingRejected, pairingRejected],
      "a refused export must not spend the window on a record nobody received"
    );

    delivery.sent += 1;
    clock += 6000;
    telemetry.report(pairingRejected);
    assert.deepEqual(emitted, [pairingRejected, pairingRejected]);
  });

  test("the ordinary batch delay is not mistaken for a refusal", () => {
    let clock = 1000;
    const delivery = { sent: 0, dropped: 0 };
    const emitted: DesktopAuthFailureEventInput[] = [];
    const telemetry = createAuthFailureTelemetry({
      emit: (input) => {
        emitted.push(input);
        return true;
      },
      getDeliveryCounters: () => ({ ...delivery }),
      now: () => clock,
    });
    const pairingRejected: DesktopAuthFailureEventInput = {
      outcome: AuthOutcome.PairingRejected,
      reason: AuthReason.CloudInternalError,
    };

    for (let attempt = 0; attempt < 200; attempt += 1) {
      clock += 50;
      telemetry.report(pairingRejected);
    }

    assert.deepEqual(emitted, [pairingRejected]);
  });

  test("a build with no relay transport keeps the window alone", () => {
    let clock = 1000;
    const emitted: DesktopAuthFailureEventInput[] = [];
    const telemetry = createAuthFailureTelemetry({
      emit: (input) => {
        emitted.push(input);
        return true;
      },
      now: () => clock,
    });
    const refreshFailed: DesktopAuthFailureEventInput = {
      outcome: AuthOutcome.TokenRefreshFailed,
      reason: AuthReason.ServerUnavailable,
    };

    telemetry.report(refreshFailed);
    clock += 6000;
    telemetry.report(refreshFailed);
    assert.deepEqual(emitted, [refreshFailed]);

    clock += AUTH_FAILURE_DEDUPE_WINDOW_MS;
    telemetry.report(refreshFailed);
    assert.deepEqual(emitted, [refreshFailed, refreshFailed]);
  });
});

describe("ISS-6334: the keyless transport reports every drop cause as one total", () => {
  test("every drop counter the transport keeps is included", () => {
    const base: KeylessTelemetryTransportDiagnostics = {
      inCooldown: false,
      sent: 7,
      droppedOversize: 0,
      droppedNoSession: 0,
      droppedRateLimited: 0,
      droppedCollectorUnavailable: 0,
      droppedInvalid: 0,
    };
    const dropCauses = [
      "droppedOversize",
      "droppedNoSession",
      "droppedRateLimited",
      "droppedCollectorUnavailable",
      "droppedInvalid",
    ] as const satisfies ReadonlyArray<
      keyof KeylessTelemetryTransportDiagnostics
    >;

    assert.equal(totalDroppedExports(base), 0);
    for (const cause of dropCauses) {
      assert.equal(
        totalDroppedExports({ ...base, [cause]: 1 }),
        1,
        `${cause} must count toward the dedupe's non-delivery evidence`
      );
    }
    assert.equal(
      totalDroppedExports({
        ...base,
        droppedOversize: 1,
        droppedNoSession: 2,
        droppedRateLimited: 3,
        droppedCollectorUnavailable: 4,
        droppedInvalid: 5,
      }),
      15
    );
  });
});

describe("ISS-6334: the production wiring exists", () => {
  const WIRED_CALLS: ReadonlyArray<{
    file: string;
    callee: string;
    option: string;
  }> = [
    {
      file: "../src/main/composition/desktop-services.ts",
      callee: "DesktopSessionManager",
      option: REPORT_AUTH_FAILURE_OPTION,
    },
    {
      file: "../src/main/app.ts",
      callee: "createObservabilityLaneRouter",
      option: REPORT_AUTH_FAILURE_OPTION,
    },
    {
      file: "../src/main/app.ts",
      callee: "createDesktopRegistration",
      option: REPORT_AUTH_FAILURE_OPTION,
    },
    {
      file: "../src/main/composition/desktop-services.ts",
      callee: "createAuthFailureTelemetry",
      option: DELIVERY_COUNTERS_OPTION,
    },
  ];

  for (const wired of WIRED_CALLS) {
    test(`${wired.callee} is constructed with ${wired.option}`, () => {
      const sourceFile = parseTypeScriptFile(
        fileURLToPath(new URL(wired.file, import.meta.url))
      );
      let wiredHere = false;
      forEachNode(sourceFile, (node) => {
        if (!isCallToNamed(node, wired.callee)) {
          return;
        }
        const argument = node.arguments?.[0];
        if (argument && ts.isObjectLiteralExpression(argument)) {
          wiredHere ||= argument.properties.some(
            (property) =>
              property.name !== undefined &&
              ts.isIdentifier(property.name) &&
              property.name.text === wired.option
          );
        }
      });
      assert.ok(
        wiredHere,
        `${wired.callee} in ${wired.file} must be given ${wired.option}, or the auth signal is dark in production`
      );
    });
  }
});

function isCallToNamed(
  node: ts.Node,
  name: string
): node is ts.CallExpression | ts.NewExpression {
  if (!(ts.isCallExpression(node) || ts.isNewExpression(node))) {
    return false;
  }
  return ts.isIdentifier(node.expression) && node.expression.text === name;
}

async function refusedRegistration(
  reportAuthFailure: (input: DesktopAuthFailureEventInput) => void,
  status: number
): Promise<{ registerCount: number; statuses: CloudSocketStatus[] }> {
  const statuses: CloudSocketStatus[] = [];
  let registerCount = 0;
  const registrar = createElectronComputeTargetRegistrar({
    getAccessTokenIssuedBy: () => Promise.resolve(null),
    onUnauthorized: () => undefined,
    getApiOrigin: () => "https://api.closedloop.test",
    getAccountAdmission: () => ({
      userId: "user-1",
      organizationId: "org-1",
      generation: 1,
    }),
    apiKeyStore: {
      getApiKey: () => REGISTRATION_API_KEY,
      getApiKeyDiagnostic: () => "available",
      getApiKeyProvenance: () => "USER_CREATED",
    },
    signDesktopRequest: () => null,
    onDesktopPopUnavailable: () => undefined,
    getGatewayId: () => "gateway-1",
    machineName: "machine-1",
    pluginVersion: undefined,
    desktopClientVersion: "0.17.500",
    reportAuthFailure,
    onRegistered: () => undefined,
    onStatusChange: (next) => statuses.push(next),
    onConnectionLost: () => undefined,
    fetchImpl: () => {
      registerCount += 1;
      return Promise.resolve(new Response(null, { status }));
    },
  });
  registrar.restart();
  await registrar.settled();
  registrar.stop();
  return { registerCount, statuses };
}
