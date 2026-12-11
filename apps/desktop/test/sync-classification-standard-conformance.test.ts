import assert from "node:assert/strict";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
  type AgentComponentInvocationSyncPart,
  AgentComponentInvocationSyncRejectReason,
} from "@repo/api/src/types/agent-component-invocation";
import {
  AgentSessionSyncMode,
  DesktopAgentSessionsSyncErrorCode,
  type SyncedComponent,
} from "@repo/api/src/types/agent-session";
import { TranscriptForbiddenCode } from "@repo/api/src/types/desktop-transcripts";
import { describe, test } from "vitest";
import { ComponentSyncSendOutcome } from "../src/main/agent-sync/agent-component-sync-dead-letter.js";
import type { BoundedFailureFoldConfig } from "../src/main/agent-sync/agent-session-sync-ack-fold.js";
import type { AgentSessionSyncTransportPayload } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AGENT_SESSION_SYNC_SCHEMA_VERSION } from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  dispatchRejectedAck,
  type RejectedAckDispatchDeps,
  type RejectedAgentSessionsAck,
} from "../src/main/agent-sync/agent-session-sync-rejection-dispatch.js";
import { AgentSessionSyncTransportError } from "../src/main/agent-sync/agent-session-sync-service-helpers.js";
import type { DesktopAgentComponentsPayload } from "../src/main/agent-sync/agent-session-sync-source.js";
import { AGENT_COMPONENT_SYNC_SCHEMA_VERSION } from "../src/main/agent-sync/agent-session-sync-source.js";
import { createDesktopAgentSessionsClient } from "../src/main/agent-sync/desktop-agent-sessions-client.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import { createDesktopAgentComponentInvocationsClient } from "../src/main/dashboard/desktop-agent-component-invocations-client.js";
import { createDesktopComponentsClient } from "../src/main/dashboard/desktop-components-client.js";
import {
  type Cell,
  type Lane,
  type Observation,
  registerLaneConformanceGuards,
  StandardClass,
} from "./helpers/sync-classification-standard.js";
import {
  FUTURE_ERROR_CODE,
  failureResponse,
  ORIGIN,
  SESSION_ID,
  TARGET,
  TOKEN,
} from "./support/sync-conformance-fixtures.js";
import { observeTranscriptLane } from "./support/transcript-conformance-lane.js";

type SessionObservation = Observation & {
  readonly pausedLane: boolean;
};

const SESSION_CELLS: readonly Cell[] = [
  {
    status: 400,
    code: DesktopAgentSessionsSyncErrorCode.ValidationFailed,
    label: "400 validation_failed",
    standard: StandardClass.Item,
  },
  { status: 413, label: "413 payload too large", standard: StandardClass.Item },
  {
    status: 401,
    label: "401 unauthenticated",
    standard: StandardClass.Environmental,
  },
  {
    status: 403,
    code: DesktopAgentSessionsSyncErrorCode.FeatureDisabled,
    label: "403 feature_disabled",
    standard: StandardClass.Environmental,
  },
  {
    status: 403,
    code: DesktopAgentSessionsSyncErrorCode.TargetNotOwned,
    label: "403 target_not_owned",
    standard: StandardClass.Environmental,
  },
  {
    status: 403,
    label: "403 uncoded (pre-FEA-3425 server)",
    standard: StandardClass.Environmental,
  },
  {
    status: 404,
    label: "404 deploy skew / recovery route missing",
    standard: StandardClass.Environmental,
  },
  {
    status: 408,
    label: "408 timeout",
    standard: StandardClass.Environmental,
  },
  {
    status: 409,
    label: "409 pending",
    standard: StandardClass.Item,
  },
  {
    status: 429,
    label: "429 rate limited",
    standard: StandardClass.Environmental,
  },
  {
    status: 500,
    label: "500 ingestion_failed",
    standard: StandardClass.Environmental,
  },
  { status: 502, label: "502 platform", standard: StandardClass.Environmental },
  { status: 503, label: "503 platform", standard: StandardClass.Environmental },
  { status: 504, label: "504 platform", standard: StandardClass.Environmental },
  {
    status: 418,
    label: "unrecognized 4xx, uncoded",
    standard: StandardClass.Environmental,
    coversUnknownDefault: true,
  },
  {
    status: 599,
    label: "unrecognized 5xx, uncoded",
    standard: StandardClass.Environmental,
    coversUnknownDefault: true,
  },
  {
    status: 418,
    code: FUTURE_ERROR_CODE,
    label: "unrecognized status naming a code this build cannot map",
    standard: StandardClass.Environmental,
    coversUnknownDefault: true,
  },
  {
    status: 422,
    label: "422 (Appendix A ITEM, named by no reason this route sends)",
    standard: StandardClass.Item,
  },
  {
    status: 422,
    code: FUTURE_ERROR_CODE,
    label: "422 naming a code this build cannot map (skew, not the row)",
    standard: StandardClass.Environmental,
  },
];

function sessionDispatchRecorder(): {
  deps: RejectedAckDispatchDeps;
  read: () => Omit<SessionObservation, "defect"> & { defect: string | null };
} {
  let charged = false;
  let deferred = false;
  let paused = false;
  const chargeFold = (config: BoundedFailureFoldConfig): void => {
    if (config.countsToward === false) {
      deferred = true;
      return;
    }
    charged = true;
    config.counter.set(SESSION_ID, (config.counter.get(SESSION_ID) ?? 0) + 1);
  };
  const deps: RejectedAckDispatchDeps = {
    nextRetryAfterMs: new Map(),
    applyBoundedFold: chargeFold,
    validationFailureDeps: () => ({
      counter: new Map<string, number>(),
      recoverableDeadLetterCountFor: () => 0,
      markForBisection: () => undefined,
      clearBisectionFlag: () => undefined,
      applyBoundedFold: chargeFold,
      logInfo: () => undefined,
      formatBytes: (bytes: number) => String(bytes),
    }),
    applyLaneStallFold: () => {
      deferred = true;
      return Promise.resolve();
    },
    transportTimeoutFoldPolicy: () => ({
      counter: new Map<string, number>(),
      maxConsecutive: 5,
      reason: DesktopAgentSessionsAckReason.TransportTimeout,
      recoverable: true,
      backoffMs: 30_000,
      recordOutboxOnDefer: false,
    }),
    deferLaneEnvironmental: () => {
      deferred = true;
      return {
        stalledSinceMs: 0,
        elapsedMs: 0,
        nextAttemptAtMs: 0,
        opened: true,
        givenUp: false,
        gaveUpAtMs: null,
      };
    },
    noteLaneAnswered: () => undefined,
    noteTransportLoss: () => undefined,
    pauseForFeatureDisabled: () => {
      deferred = true;
      paused = true;
    },
    logInfo: () => undefined,
    logWarn: () => undefined,
  };
  return {
    deps,
    read: () => ({
      class: charged ? StandardClass.Item : StandardClass.Environmental,
      pausedLane: paused,
      defect:
        charged || deferred
          ? null
          : "the dispatch neither charged nor deferred — a rejection that reaches no fold is the hot-retry defect, not a class",
    }),
  };
}

function sessionBatch(): AgentSessionSyncTransportPayload {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "batch-1",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 0,
    sessions: [],
  };
}

async function observeSessionLane(cell: Cell): Promise<SessionObservation> {
  const client = createDesktopAgentSessionsClient({
    fetch: () => Promise.resolve(failureResponse(cell)),
    getAccessToken: () => Promise.resolve(TOKEN),
    getApiOrigin: () => ORIGIN,
  });
  const ack = await client.sendBatch(sessionBatch(), TARGET);
  if (ack.accepted) {
    return {
      class: StandardClass.Environmental,
      pausedLane: false,
      defect: "the client resolved a failure response to an ACCEPTED ack",
    };
  }
  const recorder = sessionDispatchRecorder();
  await dispatchRejectedAck(
    {
      ack: ack satisfies RejectedAgentSessionsAck,
      ids: [SESSION_ID],
      syncMode: AgentSessionSyncMode.Incremental,
      payloadBytes: 1024,
      multiPartEnvelope: false,
    },
    recorder.deps
  );
  return recorder.read();
}

const INVOCATION_CELLS: readonly Cell[] = [
  { status: 400, label: "400 validation", standard: StandardClass.Item },
  { status: 413, label: "413 payload too large", standard: StandardClass.Item },
  {
    status: 401,
    label: "401 unauthenticated",
    standard: StandardClass.Environmental,
  },
  {
    status: 403,
    label: "403 policy/ownership",
    standard: StandardClass.Environmental,
  },
  {
    status: 408,
    label: "408 intermediary timeout",
    standard: StandardClass.Environmental,
  },
  {
    status: 429,
    label: "429 rate limited",
    standard: StandardClass.Environmental,
  },
  { status: 500, label: "500 server", standard: StandardClass.Environmental },
  { status: 503, label: "503 platform", standard: StandardClass.Environmental },
  {
    status: 501,
    label: "501 protocol_unsupported",
    standard: StandardClass.ProtocolAbsent,
  },
  {
    status: 418,
    label: "unrecognized 4xx",
    standard: StandardClass.Environmental,
    coversUnknownDefault: true,
  },
  {
    status: 599,
    label: "unrecognized 5xx",
    standard: StandardClass.Environmental,
    coversUnknownDefault: true,
  },
  {
    status: 404,
    label: "404 deploy skew",
    standard: StandardClass.Environmental,
  },
  {
    status: 410,
    label: "410 gone (unreachable on every route)",
    standard: StandardClass.Environmental,
  },
  {
    status: 422,
    label: "422 validation rejection (Appendix A ITEM, inherited)",
    standard: StandardClass.Item,
  },
];

function invocationPart(): AgentComponentInvocationSyncPart {
  return {
    protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
    externalSessionId: SESSION_ID,
    externalGenerationId: "a".repeat(64),
    sourceUpdatedAt: "2026-09-06T00:00:00.000Z",
    dataRevision: 1,
    sourceSequence: 1,
    partIndex: 0,
    partCount: 1,
    partHash: "b".repeat(64),
    items: [],
  };
}

async function observeInvocationLane(cell: Cell): Promise<Observation> {
  const client = createDesktopAgentComponentInvocationsClient({
    fetch: () => Promise.resolve(failureResponse(cell)),
    getAccessToken: () => Promise.resolve(TOKEN),
    getApiOrigin: () => ORIGIN,
    getComputeTargetId: () => TARGET,
  });
  const result = await client.syncPart(invocationPart());
  if (result.kind === "unavailable") {
    return { class: StandardClass.ProtocolAbsent, defect: null };
  }
  if (result.kind === "retry") {
    return { class: StandardClass.Environmental, defect: null };
  }
  if (result.ack.accepted) {
    return {
      class: StandardClass.Environmental,
      defect: "the client resolved a failure response to an ACCEPTED ack",
    };
  }
  return {
    class: StandardClass.Item,
    defect:
      result.ack.reason ===
      AgentComponentInvocationSyncRejectReason.ValidationFailed
        ? null
        : `a synthesized permanent ack named ${String(result.ack.reason)} rather than the rejection it stands for`,
  };
}

const COMPONENT_CELLS: readonly Cell[] = [
  { status: 413, label: "413 batch too large", standard: StandardClass.Item },
  {
    status: 400,
    label:
      "400 UNCODED (named exception: read as skew — old server, shared helper)",
    standard: StandardClass.Environmental,
  },
  {
    status: 400,
    code: "schema_version_unsupported",
    label:
      "400 schema_version_unsupported (coded skew: an API deploy clears it)",
    standard: StandardClass.Environmental,
  },
  {
    status: 400,
    code: "validation_failed",
    label: "400 validation_failed (coded content: the batch's own fault)",
    standard: StandardClass.Item,
  },
  {
    status: 401,
    label: "401 unauthenticated",
    standard: StandardClass.Environmental,
  },
  {
    status: 403,
    label: "403 policy/ownership",
    standard: StandardClass.Environmental,
  },
  {
    status: 404,
    label: "404 deploy skew",
    standard: StandardClass.Environmental,
  },
  {
    status: 408,
    label: "408 intermediary timeout",
    standard: StandardClass.Environmental,
  },
  {
    status: 429,
    label: "429 rate limited",
    standard: StandardClass.Environmental,
  },
  { status: 500, label: "500 server", standard: StandardClass.Environmental },
  { status: 503, label: "503 platform", standard: StandardClass.Environmental },
  {
    status: 418,
    label: "unrecognized 4xx",
    standard: StandardClass.Environmental,
    coversUnknownDefault: true,
  },
  {
    status: 599,
    label: "unrecognized 5xx",
    standard: StandardClass.Environmental,
    coversUnknownDefault: true,
  },
  {
    status: 409,
    label: "409 (unreachable on this route)",
    standard: StandardClass.Environmental,
  },
  {
    status: 422,
    label: "422 validation rejection",
    standard: StandardClass.Item,
  },
];

function componentBatch(): DesktopAgentComponentsPayload {
  const component: SyncedComponent = {
    externalId: "component-1",
    componentKind: "mcp",
    componentKey: "server",
    harness: null,
    name: null,
    version: null,
    description: null,
    sourceUrl: null,
    installPath: null,
    packId: null,
    scope: null,
    projectPath: null,
    metadata: null,
    content: "",
    contentHash: null,
    firstSeenAt: "2026-09-06T00:00:00.000Z",
    lastSeenAt: "2026-09-06T00:00:00.000Z",
    uninstalledAt: null,
  };
  return {
    schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
    batchId: "batch-1",
    syncMode: AgentSessionSyncMode.Incremental,
    componentCount: 1,
    components: [component],
  };
}

async function observeComponentLane(cell: Cell): Promise<Observation> {
  const client = createDesktopComponentsClient({
    fetch: () => Promise.resolve(failureResponse(cell)),
    getAccessToken: () => Promise.resolve(TOKEN),
    getApiOrigin: () => ORIGIN,
    getComputeTargetId: () => TARGET,
  });
  const result = await client.sync(componentBatch());
  if (result.outcome === ComponentSyncSendOutcome.Accepted) {
    return {
      class: StandardClass.Environmental,
      defect: "the client resolved a failure response as accepted",
    };
  }
  return {
    class:
      result.outcome === ComponentSyncSendOutcome.BatchRejected
        ? StandardClass.Item
        : StandardClass.Environmental,
    defect: null,
  };
}

const TRANSCRIPT_CELLS: readonly Cell[] = [
  {
    status: 400,
    label: "400 (8 KiB deterministic control body)",
    standard: StandardClass.Item,
  },
  { status: 413, label: "413 payload too large", standard: StandardClass.Item },
  {
    status: 409,
    label: "409 StaleUpload (named exception: ITEM ladder with re-plan)",
    standard: StandardClass.Item,
  },
  {
    status: 401,
    label: "401 unauthenticated",
    standard: StandardClass.Environmental,
  },
  {
    status: 429,
    label: "429 rate limited",
    standard: StandardClass.Environmental,
  },
  { status: 500, label: "500 server", standard: StandardClass.Environmental },
  {
    status: 503,
    label: "503 store outage",
    standard: StandardClass.Environmental,
  },
  {
    status: 599,
    label: "unrecognized 5xx",
    standard: StandardClass.Environmental,
    coversUnknownDefault: true,
  },
  {
    status: 403,
    code: TranscriptForbiddenCode.NotOwned,
    label: "403 transcript_target_not_owned",
    standard: StandardClass.Environmental,
  },
  {
    status: 403,
    code: TranscriptForbiddenCode.PolicyDisabled,
    label: "403 transcript_policy_disabled",
    standard: StandardClass.Environmental,
  },
  {
    status: 403,
    label: "403 bare (named exception: conflates ownership + PolicyDisabled)",
    standard: StandardClass.Environmental,
    divergence: {
      observed: StandardClass.Item,
      owner:
        "ISS-10002 (PRD-699 Phase 1 #8's tail) — ISS-8599 landed the CODED 403 on both sides; what is left is the bare one from a server predating it, which keeps the ladder until that compatibility window closes. `TRANSCRIPT_CONTROL_ROUTE_PROFILE` records the same wait as a ledger entry.",
    },
  },
  {
    status: 408,
    label: "408 intermediary timeout",
    standard: StandardClass.Environmental,
  },
  {
    status: 404,
    label: "404 deploy skew",
    standard: StandardClass.Environmental,
  },
  {
    status: 418,
    label: "unrecognized 4xx",
    standard: StandardClass.Environmental,
    coversUnknownDefault: true,
  },
  {
    status: 422,
    label: "422 validation rejection (Appendix A ITEM, inherited)",
    standard: StandardClass.Item,
  },
];

const LANES: readonly Lane[] = [
  {
    name: "session metadata",
    cells: SESSION_CELLS,
    observe: observeSessionLane,
  },
  {
    name: "invocation parts",
    cells: INVOCATION_CELLS,
    observe: observeInvocationLane,
  },
  {
    name: "component inventory",
    cells: COMPONENT_CELLS,
    observe: observeComponentLane,
  },
  {
    name: "transcript control plane",
    cells: TRANSCRIPT_CELLS,
    observe: observeTranscriptLane,
  },
];

describe("PRD-699 Appendix A classification conformance", () => {
  registerLaneConformanceGuards(LANES);
});

describe("PRD-699 Appendix A: what a bare status cannot carry", () => {
  test("session lane: a status this build already decides is not re-read from a code it cannot map", async () => {
    const mixed: readonly Cell[] = [
      {
        status: 400,
        code: FUTURE_ERROR_CODE,
        label: "400 beside an unmappable code",
        standard: StandardClass.Item,
      },
      {
        status: 429,
        code: FUTURE_ERROR_CODE,
        label: "429 beside an unmappable code",
        standard: StandardClass.Environmental,
      },
      {
        status: 403,
        code: FUTURE_ERROR_CODE,
        label: "403 beside an unmappable code",
        standard: StandardClass.Environmental,
      },
    ];
    for (const cell of mixed) {
      const observed = await observeSessionLane(cell);
      assert.equal(observed.defect, null, cell.label);
      assert.equal(
        observed.class,
        cell.standard,
        `${cell.label}: an unmappable code overrode a classification the status had already earned`
      );
    }
  });

  test("session lane: the two coded 403s share a class but not a terminal behavior", async () => {
    const cases: readonly { code: string | undefined; pauses: boolean }[] = [
      { code: DesktopAgentSessionsSyncErrorCode.FeatureDisabled, pauses: true },
      { code: DesktopAgentSessionsSyncErrorCode.TargetNotOwned, pauses: false },
      { code: undefined, pauses: false },
    ];
    for (const { code, pauses } of cases) {
      const label = `403 ${code ?? "uncoded"}`;
      const observed = await observeSessionLane({
        status: 403,
        ...(code ? { code } : {}),
        label,
        standard: StandardClass.Environmental,
      });
      assert.equal(observed.defect, null, label);
      assert.equal(
        observed.class,
        StandardClass.Environmental,
        `${label}: a 403 must never charge a row for a condition no row caused`
      );
      assert.equal(
        observed.pausedLane,
        pauses,
        pauses
          ? `${label}: a capability-off server must stand the lane down, not just defer the batch`
          : `${label}: only feature_disabled may stand the lane down — pausing on an ownership miss strands every other session too`
      );
    }
  });

  test("session lane: a network throw is not laundered into a rejection ack", async () => {
    const client = createDesktopAgentSessionsClient({
      fetch: () => Promise.reject(new TypeError("fetch failed")),
      getAccessToken: () => Promise.resolve(TOKEN),
      getApiOrigin: () => ORIGIN,
    });
    await assert.rejects(
      () => client.sendBatch(sessionBatch(), TARGET),
      AgentSessionSyncTransportError,
      "a network failure must propagate as a typed transport throw, not resolve to a rejection ack"
    );
  });

  test("invocation lane: a network throw defers rather than synthesizing a permanent ack", async () => {
    const client = createDesktopAgentComponentInvocationsClient({
      fetch: () => Promise.reject(new TypeError("fetch failed")),
      getAccessToken: () => Promise.resolve(TOKEN),
      getApiOrigin: () => ORIGIN,
      getComputeTargetId: () => TARGET,
    });
    const result = await client.syncPart(invocationPart());
    assert.equal(
      result.kind,
      "retry",
      "a dropped connection is environmental — a synthesized permanent ack would dead-letter the part at DL@5"
    );
  });
});
