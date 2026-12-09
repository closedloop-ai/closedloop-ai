import assert from "node:assert/strict";
import { COMPUTE_TARGET_REGISTRATION_INTERVAL_MS } from "@repo/api/src/types/compute-target-heartbeat";
import {
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsProperty,
} from "@repo/api/src/types/onboarding-analytics";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import ts from "typescript6";
import { afterEach, describe, test, vi } from "vitest";
import { createSessionSyncIdentityAdapter } from "../src/main/agent-sync/retained-compute-target-identity.js";
import { cloudConnectionDroppedError } from "../src/main/cloud/cloud-connection-failure.js";
import {
  type CloudSocketStatus,
  DesktopAnalyticsEventName,
} from "../src/main/cloud/cloud-protocol.js";
import type { ComputeTargetRegistrar } from "../src/main/cloud/compute-target-registrar.js";
import {
  type ConnectionLifecycleReporter,
  createConnectionLifecycleReporter,
} from "../src/main/cloud/connection-lifecycle-reporter.js";
import { createElectronComputeTargetRegistrar } from "../src/main/cloud/electron-compute-target-registrar.js";
import { createObservabilityLaneRouter } from "../src/main/cloud/observability-lane-router.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { Observability } from "../src/main/telemetry/observability.js";
import type { TelemetryTraceContext } from "../src/main/telemetry/telemetry-protocol.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";
import { CloudSocketState } from "../src/shared/cloud-socket-error.js";
import { DesktopAuthStatus } from "../src/shared/contracts.js";
import {
  findCloudStatusAssignment,
  findMethodBody,
  findStatusBranch,
  parseAppSource,
} from "./helpers/desktop-application-ast.js";
import { forEachNode } from "./helpers/ts-ast.js";

const TARGET_ID = "compute-target-iss7710";
const ANALYTICS_PATH = "/desktop/analytics";
const API_ORIGIN = "https://api.example.test";
const ESTABLISHED_EVENT =
  DesktopAnalyticsEventName.DesktopConnectionEstablished;
const POP_UNAVAILABLE_EVENT = DesktopAnalyticsEventName.DesktopPopUnavailable;
const SHARED_COMPONENT_EVENT =
  DesktopAnalyticsEventName.SharedComponentRendered;
const LOST_EVENT = DesktopAnalyticsEventName.DesktopConnectionLost;
const DEGRADED_EVENT = DesktopAnalyticsEventName.DesktopConnectionDegraded;
const HTTP_SERVICE_UNAVAILABLE = 503;
const DROPPED_ERROR = cloudConnectionDroppedError(
  String(HTTP_SERVICE_UNAVAILABLE)
);
const RELAY_UNREACHABLE_ERROR =
  "Cloud socket connection failed: relay unreachable";
const RELAY_REFUSED_ERROR =
  "Cloud socket connection failed: connection refused";
const SIGNED_IN_IDENTITY = {
  organizationId: "org-iss8687",
  userId: "user-iss8687",
};

type RegisterReply = { status: number; body: unknown };

type Harness = {
  registrar: ComputeTargetRegistrar;
  replyNext: (reply: RegisterReply) => void;
  register: () => Promise<void>;
  heartbeat: () => Promise<void>;
  postedEventNames: () => string[];
  postedTargetIds: () => string[];
  postedProperties: (eventName: string) => Record<string, unknown>[];
  telemetryTraces: (category: string) => TelemetryTraceContext[];
  telemetryCategories: () => string[];
  connectionLifecycle: ConnectionLifecycleReporter;
  registrations: () => number;
  router: ReturnType<typeof createObservabilityLaneRouter>;
};

function createHarness(): Harness {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const requests: Array<{ url: string; body: unknown }> = [];
  const telemetryEvents: EnrichedTelemetryEvent[] = [];
  const replies: RegisterReply[] = [];
  let cloudStatus: CloudSocketStatus = { state: CloudSocketState.Idle };
  let registrations = 0;

  const sessionSyncIdentity = createSessionSyncIdentityAdapter({
    getIdentity: () => SIGNED_IN_IDENTITY,
    getAuthStatus: () => DesktopAuthStatus.Authenticated,
    getApiOrigin: () => API_ORIGIN,
    getCloudStatus: () => cloudStatus,
  });

  const router = createObservabilityLaneRouter({
    getIdentity: () => ({ userId: "user-1", organizationId: "org-1" }),
    getAppVersion: () => "0.17.482",
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return Promise.resolve(
        new Response(JSON.stringify({ success: true }), { status: 200 })
      );
    }) as typeof fetch,
    getAccessToken: () => Promise.resolve("test-session-token"),
    getApiOrigin: () => API_ORIGIN,
    getPluginVersion: () => "1.0.0-test",
    onUnauthorized: () => undefined,
    ...sessionSyncIdentity.observabilityLaneIdentity(),
    getAuthStatus: () => DesktopAuthStatus.Authenticated,
    getNodeUuid: () => "1f2e3d4c-5b6a-4788-99aa-bbccddeeff00",
    isSinglePlayerInstall: () => false,
    isPreAuthSendEnabled: () => true,
  });

  Observability.init({
    telemetrySend: (event) => telemetryEvents.push(event),
    analytics: {
      send: (event) => router.sendAnalytics(event),
      flush: (options) => router.flushAnalytics(options),
    },
    desktopClientVersion: "0.0.0-test",
  });

  const connectionLifecycle = createConnectionLifecycleReporter();

  const registrar = createElectronComputeTargetRegistrar({
    getAccessTokenIssuedBy: () => Promise.resolve("test-session-token"),
    onUnauthorized: () => undefined,
    getApiOrigin: () => API_ORIGIN,
    getAccountAdmission: () => ({ ...SIGNED_IN_IDENTITY, generation: 1 }),
    apiKeyStore: {
      getApiKey: () => null,
      getApiKeyDiagnostic: () => "missing",
      getApiKeyProvenance: () => null,
    },
    signDesktopRequest: () => null,
    onDesktopPopUnavailable: () => undefined,
    getGatewayId: () => null,
    machineName: "machine-iss7710",
    pluginVersion: "1.0.0-test",
    desktopClientVersion: "0.0.0-test",
    reportAuthFailure: () => undefined,
    onRegistered: (computeTargetId) => {
      registrations += 1;
      connectionLifecycle.recordRegistration(computeTargetId);
    },
    onStatusChange: (status) => {
      cloudStatus = status;
      if (status.state === CloudSocketState.Online) {
        sessionSyncIdentity.remember(status);
        connectionLifecycle.reportOnline(status.targetId);
        router.refreshAnalyticsReadiness();
      }
      if (status.state === CloudSocketState.Degraded) {
        connectionLifecycle.reportDegraded(status.error);
      }
    },
    onConnectionLost: (reason) => connectionLifecycle.reportLost(reason),
    fetchImpl: (() => {
      const reply = replies.shift() ?? {
        status: 200,
        body: { success: true, data: { id: TARGET_ID } },
      };
      return Promise.resolve(
        new Response(JSON.stringify(reply.body), { status: reply.status })
      );
    }) as typeof fetch,
  });

  const analyticsRequests = () =>
    requests.filter((request) => request.url.includes(ANALYTICS_PATH));

  return {
    registrar,
    connectionLifecycle,
    router,
    replyNext: (reply) => replies.push(reply),
    register: async () => {
      registrar.restart();
      await registrar.settled().catch(() => undefined);
      await flushMicrotasks();
    },
    heartbeat: async () => {
      await vi.advanceTimersByTimeAsync(
        COMPUTE_TARGET_REGISTRATION_INTERVAL_MS
      );
      await registrar.settled();
      await flushMicrotasks();
    },
    postedEventNames: () =>
      analyticsRequests().map((request) =>
        String((request.body as { event?: unknown } | null)?.event ?? "")
      ),
    postedTargetIds: () =>
      analyticsRequests().map(
        (request) =>
          new URL(request.url).searchParams.get("computeTargetId") ?? ""
      ),
    telemetryCategories: () => telemetryEvents.map((event) => event.category),
    telemetryTraces: (category) =>
      telemetryEvents
        .filter((event) => event.category === category)
        .map((event) => event.trace ?? {}),
    postedProperties: (eventName) =>
      analyticsRequests()
        .map((request) => request.body as Record<string, unknown> | null)
        .filter((body) => body?.event === eventName)
        .map((body) => (body?.properties ?? {}) as Record<string, unknown>),
    registrations: () => registrations,
  };
}

async function loseConnection(harness: Harness): Promise<void> {
  harness.replyNext({
    status: HTTP_SERVICE_UNAVAILABLE,
    body: { success: false, error: "unavailable" },
  });
  await harness.heartbeat();
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}

afterEach(() => {
  vi.useRealTimers();
  Observability.initNoOp();
  gatewayLog.clear();
});

describe("ISS-7710: the connection-lifecycle emitter reaches the wire", () => {
  test("a registration puts desktop_connection_established on the analytics lane", async () => {
    const harness = createHarness();

    await harness.register();

    assert.equal(
      harness.registrations(),
      1,
      "the production registration handler must have run -- if this fails the drive itself is broken, not the emitter"
    );
    assert.deepEqual(
      harness.postedEventNames(),
      [ESTABLISHED_EVENT],
      `a registration must put exactly ${ESTABLISHED_EVENT} on the analytics lane; an empty list is the ISS-7710 silent drop, where the emitter ran but the send gate was still shut`
    );
    harness.registrar.stop();
  });

  test("the established POST is attributed to the registered compute target", async () => {
    const harness = createHarness();

    await harness.register();

    assert.deepEqual(
      harness.postedTargetIds(),
      [TARGET_ID],
      "the analytics POST must be attributed to the registered compute target, not to a stale or empty identity"
    );

    Observability.desktopPopUnavailable("session_sync", "no_key");
    await flushMicrotasks();

    const [initiated] = harness.telemetryTraces("desktop_pop.unavailable");
    assert.equal(
      initiated?.computeTargetId,
      TARGET_ID,
      "recordRegistration must apply the compute target to the telemetry lane, or every later diagnostic is anonymous"
    );
    harness.registrar.stop();
  });

  test("a reconnect after a lost registration emits again", async () => {
    const harness = createHarness();

    await harness.register();
    await loseConnection(harness);
    await harness.heartbeat();

    assert.deepEqual(
      harness.postedEventNames(),
      [ESTABLISHED_EVENT, DEGRADED_EVENT, LOST_EVENT, ESTABLISHED_EVENT],
      "a reconnect is a second connection and must emit again; collapsing to one would under-report the reconnect churn this event exists to measure"
    );
    harness.registrar.stop();
  });

  test("a heartbeat that re-registers the same target reports no second connection", async () => {
    const harness = createHarness();

    await harness.register();
    await harness.heartbeat();
    await harness.heartbeat();

    assert.equal(harness.registrations(), 3);
    assert.deepEqual(harness.postedEventNames(), [ESTABLISHED_EVENT]);
    harness.registrar.stop();
  });

  test("non-connection events are not suppressed by the same gate", async () => {
    const harness = createHarness();
    await harness.register();

    Observability.desktopPopUnavailable("session_sync", "no_key");
    Observability.rendererSurfaceAnalytics(SHARED_COMPONENT_EVENT, {});
    await flushMicrotasks();

    assert.deepEqual(
      harness.postedEventNames(),
      [ESTABLISHED_EVENT, POP_UNAVAILABLE_EVENT, SHARED_COMPONENT_EVENT],
      "while online both non-connection events must reach the analytics lane; if these dropped too the gate would be suppressing far more than the connection family"
    );
    harness.registrar.stop();
  });

  test("the loss and degraded reporters emit their own categories", async () => {
    const harness = createHarness();

    harness.connectionLifecycle.reportLost("transport close");
    harness.connectionLifecycle.reportDegraded("relay unreachable");
    await flushMicrotasks();

    assert.deepEqual(
      harness.telemetryCategories(),
      ["connection.lost", "connection.degraded"],
      "each reporter must emit its OWN category -- a loss reported as a degrade misdescribes what happened to the connection"
    );
    harness.registrar.stop();
  });

  test("a malformed registration reply emits nothing, so the event never over-reports", async () => {
    const harness = createHarness();
    harness.replyNext({ status: 200, body: { success: true, data: {} } });

    await harness.register();

    assert.equal(
      harness.registrations(),
      0,
      "an unparseable reply must not reach the app handler"
    );
    assert.deepEqual(
      harness.postedEventNames(),
      [],
      "an unparseable reply is not a connection and must put nothing on the analytics lane"
    );
    harness.registrar.stop();
  });
});

function findReporterCall(
  root: ts.Node,
  methodName: string
): ts.CallExpression | undefined {
  let call: ts.CallExpression | undefined;
  forEachNode(root, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === methodName &&
      ts.isPropertyAccessExpression(node.expression.expression) &&
      node.expression.expression.expression.kind ===
        ts.SyntaxKind.ThisKeyword &&
      node.expression.expression.name.text === "connectionLifecycle"
    ) {
      call = node;
    }
  });
  return call;
}

function callsReporter(root: ts.Node, methodName: string): boolean {
  return findReporterCall(root, methodName) !== undefined;
}

function appPropertyInitializer(
  sourceFile: ts.SourceFile,
  name: string
): ts.Node | undefined {
  let initializer: ts.Node | undefined;
  forEachNode(sourceFile, (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name
    ) {
      initializer = node.initializer;
    }
  });
  return initializer;
}

describe("ISS-7710: app.ts reports the connection after the status is applied", () => {
  test("onCloudRegistrationStatus reports the connection, and onRegistered does not", () => {
    const sourceFile = parseAppSource();

    const statusBody = findMethodBody(sourceFile, "onCloudRegistrationStatus");
    assert.ok(
      statusBody,
      "DesktopApplication must still declare onCloudRegistrationStatus()"
    );
    const onlineBranch = findStatusBranch(statusBody, "online");
    assert.ok(
      onlineBranch,
      'onCloudRegistrationStatus must still branch on status.state === "online"'
    );
    const reportOnlineCall = findReporterCall(onlineBranch, "reportOnline");
    assert.ok(
      reportOnlineCall,
      "the online branch must call this.connectionLifecycle.reportOnline(), or no connection is ever reported no matter how open the send gate is"
    );
    assert.equal(
      callsReporter(onlineBranch, "reportLost"),
      false,
      "the online branch must not report a loss -- one status transition is one event"
    );

    const cloudStatusAssignment = findCloudStatusAssignment(statusBody);
    assert.ok(
      cloudStatusAssignment,
      "onCloudRegistrationStatus must still assign this.cloudStatus = status"
    );
    assert.ok(
      reportOnlineCall.pos > cloudStatusAssignment.end,
      "reportOnline() must come AFTER this.cloudStatus = status; reporting first re-creates ISS-7710 -- the gate reads the stale status and silently drops the event"
    );

    const registeredHandler = appPropertyInitializer(
      sourceFile,
      "onRegistered"
    );
    assert.ok(
      registeredHandler,
      "app.ts must still wire an onRegistered handler onto the registrar"
    );
    assert.ok(
      callsReporter(registeredHandler, "recordRegistration"),
      "onRegistered must record the registration -- it is the only callback holding the target id before the online status applies"
    );
    assert.equal(
      callsReporter(registeredHandler, "reportOnline"),
      false,
      "onRegistered must NOT report: it runs before the registrar applies the online status, which is the ISS-7710 silent drop"
    );
  });

  test("onConnectionLost and the degraded branch route through the reporter", () => {
    const sourceFile = parseAppSource();

    const lostHandler = appPropertyInitializer(sourceFile, "onConnectionLost");
    assert.ok(
      lostHandler,
      "app.ts must still wire an onConnectionLost handler"
    );
    assert.ok(
      callsReporter(lostHandler, "reportLost"),
      "a lost registration must report through the reporter"
    );

    const statusBody = findMethodBody(sourceFile, "onCloudRegistrationStatus");
    assert.ok(statusBody, "onCloudRegistrationStatus() must exist");
    const degradedBranch = findStatusBranch(statusBody, "degraded");
    assert.ok(
      degradedBranch,
      'onCloudRegistrationStatus must still branch on status.state === "degraded"'
    );
    assert.ok(
      callsReporter(degradedBranch, "reportDegraded"),
      "the degraded branch must report through the reporter, so one module owns every connection-lifecycle emit"
    );
    assert.equal(
      callsReporter(degradedBranch, "reportOnline"),
      false,
      "the degraded branch must not report a connection -- that would invent an establishment out of a failure"
    );
  });
});

describe("ISS-8687: the loss family reaches the wire under the retained identity", () => {
  test("a lost registration puts desktop_connection_lost on the analytics lane", async () => {
    const harness = createHarness();

    await harness.register();
    await loseConnection(harness);

    assert.ok(
      harness.postedEventNames().includes(LOST_EVENT),
      `a lost registration must put ${LOST_EVENT} on the analytics lane; its absence is the ISS-8687 drop, where the emitter ran and the gate resolved no compute target`
    );
    harness.registrar.stop();
  });

  test("the lost POST carries the degraded cause and the retained target", async () => {
    const harness = createHarness();

    await harness.register();
    await loseConnection(harness);

    assert.deepEqual(
      harness
        .postedProperties(LOST_EVENT)
        .map((properties) => properties.reason),
      [DROPPED_ERROR],
      "the lost event must carry why the link went down"
    );
    const lostIndex = harness.postedEventNames().indexOf(LOST_EVENT);
    assert.equal(
      harness.postedTargetIds()[lostIndex],
      TARGET_ID,
      "the send must be attributed to the RETAINED target from the last registration; any other value would file the loss against the wrong machine"
    );
    harness.registrar.stop();
  });

  test("a degraded status puts desktop_connection_degraded on the wire", async () => {
    const harness = createHarness();

    await harness.register();
    await loseConnection(harness);

    assert.deepEqual(
      harness
        .postedProperties(DEGRADED_EVENT)
        .map((properties) => properties.error),
      [DROPPED_ERROR],
      "the degraded event must carry the exact error the registrar published"
    );
    harness.registrar.stop();
  });

  test("a degradation that was never online reports no loss", async () => {
    const harness = createHarness();
    harness.replyNext({
      status: HTTP_SERVICE_UNAVAILABLE,
      body: { success: false, error: "unavailable" },
    });

    await harness.register();

    assert.deepEqual(harness.telemetryCategories(), ["connection.degraded"]);
    harness.registrar.stop();
  });

  test("a repeated degrade with the same cause posts once", async () => {
    const harness = createHarness();

    await harness.register();
    harness.connectionLifecycle.reportDegraded(RELAY_UNREACHABLE_ERROR);
    harness.connectionLifecycle.reportDegraded(RELAY_UNREACHABLE_ERROR);
    await flushMicrotasks();

    assert.deepEqual(
      harness
        .postedProperties(DEGRADED_EVENT)
        .map((properties) => properties.error),
      [RELAY_UNREACHABLE_ERROR],
      "a retry that fails for the cause already reported must not post again -- one degradation is one event, whatever the retry loop does afterwards"
    );
    harness.registrar.stop();
  });

  test("a changed cause is never suppressed", async () => {
    const harness = createHarness();

    await harness.register();
    harness.connectionLifecycle.reportDegraded(RELAY_UNREACHABLE_ERROR);
    harness.connectionLifecycle.reportDegraded(RELAY_REFUSED_ERROR);
    await flushMicrotasks();

    assert.deepEqual(
      harness
        .postedProperties(DEGRADED_EVENT)
        .map((properties) => properties.error),
      [RELAY_UNREACHABLE_ERROR, RELAY_REFUSED_ERROR],
      "a degradation whose cause changed must report -- suppressing it would hide exactly the transition an incident review is looking for"
    );
    harness.registrar.stop();
  });

  test("a recovery re-arms the same cause", async () => {
    const harness = createHarness();

    await harness.register();
    harness.connectionLifecycle.reportDegraded(RELAY_UNREACHABLE_ERROR);
    harness.connectionLifecycle.reportOnline(TARGET_ID);
    harness.connectionLifecycle.reportDegraded(RELAY_UNREACHABLE_ERROR);
    await flushMicrotasks();

    assert.deepEqual(
      harness
        .postedProperties(DEGRADED_EVENT)
        .map((properties) => properties.error),
      [RELAY_UNREACHABLE_ERROR, RELAY_UNREACHABLE_ERROR],
      "a degradation after a recovery is a new degradation; a latch that outlived the episode would under-report every outage after the first"
    );
    harness.registrar.stop();
  });

  test("a non-lifecycle analytics event is still dropped while offline", async () => {
    const harness = createHarness();

    await harness.register();
    await loseConnection(harness);

    Observability.desktopPopUnavailable("session_sync", "no_key");
    await flushMicrotasks();

    assert.equal(
      harness.postedEventNames().includes(POP_UNAVAILABLE_EVENT),
      false,
      "a non-family event emitted while offline must still be dropped; if this posts, the retained identity was applied to the whole lane and not just the loss family"
    );
    assert.ok(
      harness.postedEventNames().includes(LOST_EVENT),
      "...while the loss event from the same offline moment IS carried -- the two halves together are what pin the exemption to the family"
    );
    harness.registrar.stop();
  });

  test("a client that never connected reports no loss", async () => {
    const harness = createHarness();

    harness.connectionLifecycle.reportLost("dial failed");
    await flushMicrotasks();

    assert.deepEqual(
      harness.postedEventNames(),
      [],
      "with no registration ever received there is no compute target to attribute the loss to, so nothing may be sent"
    );
    harness.registrar.stop();
  });
});

describe("ISS-12420: connection readiness drains onboarding analytics", () => {
  test("online status alone drains a pending onboarding event", async () => {
    const harness = createHarness();
    const properties = {
      [OnboardingAnalyticsProperty.FlowId]:
        "90069504-7d38-4678-9e99-88637ed9333a",
      [OnboardingAnalyticsProperty.Step]: OnboardingPhase.SyncPolicy,
    };
    harness.router.sendAnalytics({
      event: OnboardingAnalyticsEvent.StepViewed,
      occurredAt: "2026-10-09T16:58:09.615Z",
      properties,
    });
    assert.deepEqual(harness.postedEventNames(), []);
    await harness.register();
    assert.deepEqual(
      harness.postedProperties(OnboardingAnalyticsEvent.StepViewed),
      [properties]
    );
    assert.deepEqual(harness.postedTargetIds(), [TARGET_ID, TARGET_ID]);
    harness.router.dispose();
    harness.registrar.stop();
  });
});
