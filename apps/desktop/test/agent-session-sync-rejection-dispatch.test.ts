import assert from "node:assert/strict";
import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { test } from "vitest";
import type { BoundedFailureFoldConfig } from "../src/main/agent-sync/agent-session-sync-ack-fold.js";
import { SessionEnvironmentalDeferClass } from "../src/main/agent-sync/agent-session-sync-lane-stall-fold.js";
import {
  dispatchRejectedAck,
  type RejectedAckDispatchDeps,
  type RejectedAgentSessionsAck,
} from "../src/main/agent-sync/agent-session-sync-rejection-dispatch.js";
import {
  DesktopAgentSessionsAckReason,
  type DesktopAgentSessionsAckReason as DesktopAgentSessionsAckReasonType,
  UNKNOWN_ACK_REASON,
} from "../src/main/cloud/cloud-protocol.js";

test("dispatchRejectedAck routes every declared reason to its required collaborators", async () => {
  for (const reason of Object.values(DesktopAgentSessionsAckReason)) {
    const harness = createHarness();

    await dispatchRejectedAck(
      {
        ack: { accepted: false, reason },
        ids: [sessionId],
        syncMode: AgentSessionSyncMode.Incremental,
        payloadBytes: 1024,
        multiPartEnvelope: false,
      },
      harness.deps
    );

    const expected = expectationFor(reason);
    assert.deepEqual(harness.calls.order, expected.order, reason);
    assert.deepEqual(harness.calls.foldReasons, expected.foldReasons, reason);
    assert.deepEqual(
      harness.calls.laneStallClasses,
      expected.laneStallClasses,
      reason
    );
    assert.deepEqual(
      harness.calls.laneDeferredIds,
      expected.laneDeferredIds,
      reason
    );
    assert.deepEqual(harness.counterSnapshot(), expected.counters, reason);
  }
});

test("ISS-8595: an ack reason this build cannot name defers as environmental, with budgets intact", async () => {
  const harness = createHarness();
  const ack: RejectedAgentSessionsAck = {
    accepted: false,
    reason: UNKNOWN_ACK_REASON,
    unrecognizedReason: futureAckReason,
  };

  await dispatchRejectedAck(
    {
      ack,
      ids: [sessionId],
      syncMode: AgentSessionSyncMode.Incremental,
      payloadBytes: 1024,
      multiPartEnvelope: false,
    },
    harness.deps
  );

  assert.deepEqual(
    harness.calls.order,
    [DispatchCollaborator.LogWarn, DispatchCollaborator.ApplyLaneStallFold],
    "an unknown reason is folded, not merely logged — logging and returning is the hot-retry defect"
  );
  assert.deepEqual(
    harness.calls.laneStallClasses,
    [SessionEnvironmentalDeferClass.UnknownAckReason],
    "and it is folded as the UNKNOWN class, so its evidence is not filed under another reason's tally"
  );
  assert.deepEqual(
    harness.calls.laneStallSettled,
    [SessionEnvironmentalDeferClass.UnknownAckReason],
    "and the dispatch waited for that fold — its durable stall clock is this class's only terminal bound"
  );
  assert.ok(
    harness.calls.warnMessages[0]?.includes(futureAckReason),
    "the reason the PEER used is still named in the log, though the classification is a fixed spelling"
  );
  assert.deepEqual(
    harness.counterSnapshot(),
    emptyCounterSnapshot(),
    "and no row budget is charged for a reason this build cannot even classify"
  );
});

test("ISS-8595: an ack that bypassed the transport's resolution still degrades to the same safe default", async () => {
  const harness = createHarness();
  const ack = {
    accepted: false,
    reason: futureAckReason,
  } as unknown as RejectedAgentSessionsAck;

  await dispatchRejectedAck(
    {
      ack,
      ids: [sessionId],
      syncMode: AgentSessionSyncMode.Incremental,
      payloadBytes: 1024,
      multiPartEnvelope: false,
    },
    harness.deps
  );

  assert.deepEqual(harness.calls.order, [
    DispatchCollaborator.LogWarn,
    DispatchCollaborator.ApplyLaneStallFold,
  ]);
  assert.deepEqual(harness.calls.laneStallClasses, [
    SessionEnvironmentalDeferClass.UnknownAckReason,
  ]);
  assert.deepEqual(
    harness.counterSnapshot(),
    emptyCounterSnapshot(),
    "it must never throw and never charge a row — the fallthrough is a degrade, not a trap"
  );
});

test("ISS-8595: a KNOWN reason is unaffected by the unknown-reason fallback", async () => {
  const harness = createHarness();

  await dispatchRejectedAck(
    {
      ack: {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.ValidationFailed,
      },
      ids: [sessionId],
      syncMode: AgentSessionSyncMode.Incremental,
      payloadBytes: 1024,
      multiPartEnvelope: false,
    },
    harness.deps
  );

  assert.deepEqual(harness.calls.order, [
    DispatchCollaborator.NoteLaneAnswered,
    DispatchCollaborator.ApplyBoundedFold,
  ]);
  assert.deepEqual(
    harness.calls.laneStallClasses,
    [],
    "a row-attributable rejection never reaches the environmental fold"
  );
  assert.equal(
    harness.counterSnapshot().validationFailed,
    1,
    "and it still charges the budget it is supposed to charge"
  );
});

test("ISS-10014: a Retry-After on the ack reaches the fold that can honor it", async () => {
  const harness = createHarness();

  await dispatchRejectedAck(
    {
      ack: {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.RateLimited,
        retryAfterMs: 600_000,
      },
      ids: [sessionId],
      syncMode: AgentSessionSyncMode.Incremental,
      payloadBytes: 1024,
      multiPartEnvelope: false,
    },
    harness.deps
  );

  assert.deepEqual(
    harness.calls.laneStallRetryAfters,
    [600_000],
    "the wait the server asked for is handed to the fold, not dropped in the hop that connects them"
  );
});

test("ISS-10014: a Retry-After on a lane-gate reason reaches the gate, not only the stall fold", async () => {
  const harness = createHarness();

  await dispatchRejectedAck(
    {
      ack: {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.TargetNotOwned,
        retryAfterMs: 3_600_000,
      },
      ids: [sessionId],
      syncMode: AgentSessionSyncMode.Incremental,
      payloadBytes: 1024,
      multiPartEnvelope: false,
    },
    harness.deps
  );

  assert.deepEqual(
    harness.calls.laneDeferRetryAfters,
    [3_600_000],
    "the wait the server asked for is handed to the lane gate"
  );
});

test("ISS-10014: an ack with no hint hands the fold no wait at all", async () => {
  const harness = createHarness();

  await dispatchRejectedAck(
    {
      ack: {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.RateLimited,
      },
      ids: [sessionId],
      syncMode: AgentSessionSyncMode.Incremental,
      payloadBytes: 1024,
      multiPartEnvelope: false,
    },
    harness.deps
  );

  assert.deepEqual(
    harness.calls.laneStallRetryAfters,
    [ABSENT_RETRY_AFTER],
    "an older cloud sends no header, and the dispatch must pass that absence through as an absence rather than manufacture a wait of zero"
  );
});

test("ISS-10014: a hint on a class a wait cannot fix holds nothing at all", async () => {
  for (const reason of [
    DesktopAgentSessionsAckReason.ValidationFailed,
    DesktopAgentSessionsAckReason.FeatureDisabled,
  ]) {
    const harness = createHarness();

    await dispatchRejectedAck(
      {
        ack: { accepted: false, reason, retryAfterMs: 600_000 },
        ids: [sessionId],
        syncMode: AgentSessionSyncMode.Incremental,
        payloadBytes: 1024,
        multiPartEnvelope: false,
      },
      harness.deps
    );

    assert.deepEqual(
      harness.calls.laneStallRetryAfters,
      [],
      `${reason}: a rejection the row itself caused must never reach the stall fold, hint or no hint`
    );
    assert.deepEqual(
      harness.calls.laneDeferRetryAfters,
      [],
      `${reason}: nor the lane gate — a bad request carrying Retry-After must not hold the session queue open`
    );
  }
});

test("PLN-2028: each lane-wide environmental class defers with its own cause", async () => {
  const expectedReasons: [DesktopAgentSessionsAckReasonType, SyncReason][] = [
    [DesktopAgentSessionsAckReason.Unauthenticated, SyncReason.Unauthenticated],
    [DesktopAgentSessionsAckReason.TargetNotOwned, SyncReason.TargetNotOwned],
    [
      DesktopAgentSessionsAckReason.TransportUnavailable,
      SyncReason.TransportUnavailable,
    ],
  ];

  for (const [ackReason, expected] of expectedReasons) {
    const harness = createHarness();

    await dispatchRejectedAck(
      {
        ack: { accepted: false, reason: ackReason },
        ids: [sessionId],
        syncMode: AgentSessionSyncMode.Incremental,
        payloadBytes: 1024,
        multiPartEnvelope: false,
      },
      harness.deps
    );

    assert.deepEqual(
      harness.calls.laneDeferReasons,
      [expected],
      `${ackReason} must defer with its own cause, not a shared placeholder`
    );
  }
});

function createHarness(): Harness {
  const validationFailedCountById = new Map<string, number>();
  const transportTimeoutCountById = new Map<string, number>();
  const boundedFoldCountsByReason = new Map<string, number>();
  const calls: RecordedCalls = {
    laneDeferredIds: [],
    laneDeferReasons: [],
    order: [],
    foldReasons: [],
    laneStallClasses: [],
    laneStallSettled: [],
    laneStallRetryAfters: [],
    laneDeferRetryAfters: [],
    warnMessages: [],
  };
  const deps: RejectedAckDispatchDeps = {
    nextRetryAfterMs: new Map(),
    applyBoundedFold: (config) => {
      calls.order.push(DispatchCollaborator.ApplyBoundedFold);
      calls.foldReasons.push(config.reason);
      increment(config.counter, sessionId);
      increment(boundedFoldCountsByReason, config.reason);
    },
    validationFailureDeps: () => ({
      counter: validationFailedCountById,
      recoverableDeadLetterCountFor: () => 0,
      markForBisection: () => undefined,
      clearBisectionFlag: () => undefined,
      applyBoundedFold: (config) => {
        calls.order.push(DispatchCollaborator.ApplyBoundedFold);
        calls.foldReasons.push(config.reason);
        increment(config.counter, sessionId);
      },
      logInfo: () => undefined,
      formatBytes: (bytes) => String(bytes),
    }),
    applyLaneStallFold: (input) => {
      calls.order.push(DispatchCollaborator.ApplyLaneStallFold);
      calls.laneStallClasses.push(input.deferClass);
      calls.laneStallRetryAfters.push(input.retryAfterMs ?? ABSENT_RETRY_AFTER);
      return Promise.resolve().then(() => {
        calls.laneStallSettled.push(input.deferClass);
      });
    },
    transportTimeoutFoldPolicy: () => {
      calls.order.push(DispatchCollaborator.TransportTimeoutFoldPolicy);
      return transportTimeoutFoldPolicy(transportTimeoutCountById);
    },
    deferLaneEnvironmental: (ids, reason, retryAfterMs) => {
      calls.order.push(DispatchCollaborator.DeferLaneEnvironmental);
      calls.laneDeferredIds.push(...ids);
      calls.laneDeferReasons.push(reason);
      calls.laneDeferRetryAfters.push(retryAfterMs ?? ABSENT_RETRY_AFTER);
      return {
        stalledSinceMs: 0,
        elapsedMs: 0,
        nextAttemptAtMs: 0,
        opened: true,
        givenUp: false,
        gaveUpAtMs: null,
      };
    },
    noteLaneAnswered: () => {
      calls.order.push(DispatchCollaborator.NoteLaneAnswered);
    },
    noteTransportLoss: () => {
      calls.order.push(DispatchCollaborator.NoteTransportLoss);
    },
    pauseForFeatureDisabled: () => {
      calls.order.push(DispatchCollaborator.PauseForFeatureDisabled);
    },
    logInfo: () => {
      calls.order.push(DispatchCollaborator.LogInfo);
    },
    logWarn: (message) => {
      calls.order.push(DispatchCollaborator.LogWarn);
      calls.warnMessages.push(message);
    },
  };

  return {
    deps,
    calls,
    counterSnapshot: () => ({
      validationFailed: validationFailedCountById.get(sessionId) ?? 0,
      ackTimeout:
        boundedFoldCountsByReason.get(
          DesktopAgentSessionsAckReason.AckTimeout
        ) ?? 0,
      transportTimeout: transportTimeoutCountById.get(sessionId) ?? 0,
    }),
  };
}

function expectationFor(
  reason: DesktopAgentSessionsAckReasonType
): Expectation {
  const counters = emptyCounterSnapshot();
  if (reason === DesktopAgentSessionsAckReason.ValidationFailed) {
    counters.validationFailed = 1;
    return {
      order: [
        DispatchCollaborator.NoteLaneAnswered,
        DispatchCollaborator.ApplyBoundedFold,
      ],
      foldReasons: [DesktopAgentSessionsAckReason.ValidationFailed],
      laneStallClasses: [],
      laneDeferredIds: [],
      counters,
    };
  }
  if (reason === DesktopAgentSessionsAckReason.FeatureDisabled) {
    return {
      order: [
        DispatchCollaborator.PauseForFeatureDisabled,
        DispatchCollaborator.LogInfo,
      ],
      foldReasons: [],
      laneStallClasses: [],
      laneDeferredIds: [],
      counters,
    };
  }
  if (reason === DesktopAgentSessionsAckReason.Unauthenticated) {
    return {
      order: [
        DispatchCollaborator.DeferLaneEnvironmental,
        DispatchCollaborator.LogInfo,
      ],
      foldReasons: [],
      laneStallClasses: [],
      laneDeferredIds: [sessionId],
      counters,
    };
  }
  if (reason === DesktopAgentSessionsAckReason.TargetNotOwned) {
    return {
      order: [
        DispatchCollaborator.DeferLaneEnvironmental,
        DispatchCollaborator.LogWarn,
      ],
      foldReasons: [],
      laneStallClasses: [],
      laneDeferredIds: [sessionId],
      counters,
    };
  }
  if (reason === DesktopAgentSessionsAckReason.AckTimeout) {
    return {
      order: [DispatchCollaborator.ApplyLaneStallFold],
      foldReasons: [],
      laneStallClasses: [SessionEnvironmentalDeferClass.AckTimeout],
      laneDeferredIds: [],
      counters,
    };
  }
  if (reason === DesktopAgentSessionsAckReason.TransportTimeout) {
    counters.transportTimeout = 1;
    return {
      order: [
        DispatchCollaborator.TransportTimeoutFoldPolicy,
        DispatchCollaborator.ApplyBoundedFold,
      ],
      foldReasons: [DesktopAgentSessionsAckReason.TransportTimeout],
      laneStallClasses: [],
      laneDeferredIds: [],
      counters,
    };
  }
  if (reason === DesktopAgentSessionsAckReason.RateLimited) {
    return {
      order: [DispatchCollaborator.ApplyLaneStallFold],
      foldReasons: [],
      laneStallClasses: [SessionEnvironmentalDeferClass.RateLimited],
      laneDeferredIds: [],
      counters,
    };
  }
  if (reason === DesktopAgentSessionsAckReason.TransportUnavailable) {
    return {
      order: [
        DispatchCollaborator.NoteTransportLoss,
        DispatchCollaborator.DeferLaneEnvironmental,
        DispatchCollaborator.LogInfo,
      ],
      foldReasons: [],
      laneStallClasses: [],
      laneDeferredIds: [sessionId],
      counters,
    };
  }
  if (reason === DesktopAgentSessionsAckReason.IngestionFailed) {
    return {
      order: [DispatchCollaborator.ApplyLaneStallFold],
      foldReasons: [],
      laneStallClasses: [SessionEnvironmentalDeferClass.IngestionFailed],
      laneDeferredIds: [],
      counters,
    };
  }
  throw new Error(`missing expectation for ${reason satisfies never}`);
}

function emptyCounterSnapshot(): CounterSnapshot {
  return {
    validationFailed: 0,
    ackTimeout: 0,
    transportTimeout: 0,
  };
}

function increment(counter: Map<string, number>, id: string): void {
  counter.set(id, (counter.get(id) ?? 0) + 1);
}

function transportTimeoutFoldPolicy(
  counter: Map<string, number>
): Omit<BoundedFailureFoldConfig, "ids" | "syncMode" | "payloadBytes"> {
  return {
    counter,
    maxConsecutive: 3,
    reason: DesktopAgentSessionsAckReason.TransportTimeout,
    recoverable: true,
    backoffMs: 1000,
    recordOutboxOnDefer: false,
  };
}

const DispatchCollaborator = {
  ApplyBoundedFold: "applyBoundedFold",
  ApplyLaneStallFold: "applyLaneStallFold",
  DeferLaneEnvironmental: "deferLaneEnvironmental",
  LogInfo: "logInfo",
  LogWarn: "logWarn",
  NoteLaneAnswered: "noteLaneAnswered",
  NoteTransportLoss: "noteTransportLoss",
  PauseForFeatureDisabled: "pauseForFeatureDisabled",
  TransportTimeoutFoldPolicy: "transportTimeoutFoldPolicy",
} as const;

const futureAckReason = "future_ack_reason";
const sessionId = "session-1";

const ABSENT_RETRY_AFTER = "absent" as const;

type DispatchCollaborator =
  (typeof DispatchCollaborator)[keyof typeof DispatchCollaborator];

type RecordedCalls = {
  order: DispatchCollaborator[];
  foldReasons: string[];
  laneStallClasses: SessionEnvironmentalDeferClass[];
  laneDeferredIds: string[];
  laneStallSettled: SessionEnvironmentalDeferClass[];
  laneDeferReasons: SyncReason[];
  laneStallRetryAfters: (number | typeof ABSENT_RETRY_AFTER)[];
  laneDeferRetryAfters: (number | typeof ABSENT_RETRY_AFTER)[];
  warnMessages: string[];
};

type CounterSnapshot = {
  validationFailed: number;
  ackTimeout: number;
  transportTimeout: number;
};

type Expectation = {
  order: DispatchCollaborator[];
  foldReasons: string[];
  laneStallClasses: SessionEnvironmentalDeferClass[];
  laneDeferredIds: string[];
  counters: CounterSnapshot;
};

type Harness = {
  deps: RejectedAckDispatchDeps;
  calls: RecordedCalls;
  counterSnapshot: () => CounterSnapshot;
};
