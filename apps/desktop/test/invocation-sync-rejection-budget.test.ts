import assert from "node:assert/strict";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
  AgentComponentInvocationSyncRejectReason,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, it } from "vitest";
import { AgentComponentInvocationSyncLocalError } from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import { AgentComponentInvocationSyncService } from "../src/main/agent-sync/agent-component-invocation-sync-service.js";
import {
  DEAD_LETTER_RETRY_MAX_MS,
  deadLetterRetryDelayMs,
} from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import { SESSION_MISSING_MAX_RETRY_AGE_MS } from "../src/main/agent-sync/invocation-sync-rejection-policy.js";
import {
  FakeSource,
  part,
  SESSION_MISSING_HORIZON_INTACT_AT,
  SESSION_MISSING_HORIZON_SPENT_AT,
} from "./helpers/invocation-sync-service-fixtures.js";

const BEYOND_EVERY_BUDGET = 500;

const TERMINAL_BEHAVIOUR_BY_REASON: ReadonlyArray<{
  reason: AgentComponentInvocationSyncRejectReason;
  deadLetters: boolean;
}> = [
  {
    reason: AgentComponentInvocationSyncRejectReason.ValidationFailed,
    deadLetters: true,
  },
  {
    reason: AgentComponentInvocationSyncRejectReason.PartConflict,
    deadLetters: true,
  },
  {
    reason: AgentComponentInvocationSyncRejectReason.GenerationConflict,
    deadLetters: true,
  },
  {
    reason: AgentComponentInvocationSyncRejectReason.ProtocolUnsupported,
    deadLetters: false,
  },
  {
    reason: AgentComponentInvocationSyncRejectReason.IngestionFailed,
    deadLetters: false,
  },
];

const UNKNOWN_REASON_WIRE_VALUE: string = "reason_added_after_this_build";
const PROTOTYPE_REASON_WIRE_VALUE: string = "__proto__";

const UNKNOWN_FUTURE_REJECT_REASON =
  UNKNOWN_REASON_WIRE_VALUE as AgentComponentInvocationSyncRejectReason;

const PROTOTYPE_SHAPED_REJECT_REASON =
  PROTOTYPE_REASON_WIRE_VALUE as AgentComponentInvocationSyncRejectReason;

describe("ISS-5789 invocation sync rejection budget", () => {
  for (const { reason, deadLetters } of TERMINAL_BEHAVIOUR_BY_REASON) {
    it(`ISS-5789: ${reason} ${deadLetters ? "dead-letters" : "keeps retrying"} once every budget is spent`, async () => {
      const source = new FakeSource(
        part(),
        BEYOND_EVERY_BUDGET
      ).withPermanentAttemptCount(BEYOND_EVERY_BUDGET);
      const service = new AgentComponentInvocationSyncService({
        isReady: () => true,
        getSource: () => source,
        getComputeTargetId: () => "target-1",
        sendPart: (pending) =>
          Promise.resolve({
            kind: "ack" as const,
            ack: {
              accepted: false as const,
              protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
              externalGenerationId: pending.externalGenerationId,
              partIndex: pending.partIndex,
              partHash: pending.partHash,
              reason,
            },
          }),
        now: () => new Date("2026-08-10T12:00:00.000Z"),
      });

      await service.syncOnce();

      assert.equal(
        source.deadLetterCalls,
        deadLetters ? 1 : 0,
        `${reason} must ${deadLetters ? "exhaust" : "never exhaust"} the row's budget`
      );
      assert.equal(
        source.entries.length,
        deadLetters ? 0 : 1,
        deadLetters
          ? "a permanently rejected part must leave the queue"
          : "a transiently rejected part must stay queued for another attempt"
      );
    });
  }

  it("ISS-5789: an unrecognized reason defers instead of dead-lettering", async () => {
    const source = new FakeSource(
      part(),
      BEYOND_EVERY_BUDGET
    ).withPermanentAttemptCount(BEYOND_EVERY_BUDGET);
    const service = new AgentComponentInvocationSyncService({
      isReady: () => true,
      getSource: () => source,
      getComputeTargetId: () => "target-1",
      sendPart: (pending) =>
        Promise.resolve({
          kind: "ack" as const,
          ack: {
            accepted: false as const,
            protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
            externalGenerationId: pending.externalGenerationId,
            partIndex: pending.partIndex,
            partHash: pending.partHash,
            reason: UNKNOWN_FUTURE_REJECT_REASON,
          },
        }),
      now: () => new Date("2026-08-10T12:00:00.000Z"),
    });

    await service.syncOnce();

    assert.equal(
      source.deadLetterCalls,
      0,
      "a reason this build cannot interpret must never strand the part"
    );
    assert.equal(source.entries.length, 1);
  });

  it("ISS-5789: a prototype-shaped reason resolves to the transient default, not an inherited property", async () => {
    const source = new FakeSource(
      part(),
      BEYOND_EVERY_BUDGET
    ).withPermanentAttemptCount(BEYOND_EVERY_BUDGET);
    const service = new AgentComponentInvocationSyncService({
      isReady: () => true,
      getSource: () => source,
      getComputeTargetId: () => "target-1",
      sendPart: (pending) =>
        Promise.resolve({
          kind: "ack" as const,
          ack: {
            accepted: false as const,
            protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
            externalGenerationId: pending.externalGenerationId,
            partIndex: pending.partIndex,
            partHash: pending.partHash,
            reason: PROTOTYPE_SHAPED_REJECT_REASON,
          },
        }),
      now: () => new Date("2026-08-10T12:00:00.000Z"),
    });

    await service.syncOnce();

    assert.equal(source.deadLetterCalls, 0);
    assert.equal(source.entries.length, 1);
  });
});

describe("ISS-5789 session_missing horizon vs the session lane's recovery ladder", () => {
  it("outlasts the parent's entire escalating dead-letter ladder", () => {
    let cumulativeMs = 0;
    for (let cycle = 1; cycle <= PARENT_RECOVERY_CYCLES_COVERED; cycle++) {
      cumulativeMs += deadLetterRetryDelayMs(cycle);
    }

    assert.ok(
      SESSION_MISSING_MAX_RETRY_AGE_MS > cumulativeMs,
      `the horizon spans ${SESSION_MISSING_MAX_RETRY_AGE_MS}ms but the parent's first ${PARENT_RECOVERY_CYCLES_COVERED} recovery cycles span ${cumulativeMs}ms`
    );
  });

  it("does not claim to outlast an unbounded sequence of parent recovery cycles", () => {
    assert.equal(
      deadLetterRetryDelayMs(PARENT_RECOVERY_CYCLES_COVERED + 50),
      DEAD_LETTER_RETRY_MAX_MS,
      "the parent ladder is pinned at its cap and still re-arming"
    );
    assert.ok(
      SESSION_MISSING_MAX_RETRY_AGE_MS <
        DEAD_LETTER_RETRY_MAX_MS * PARENT_RECOVERY_CYCLES_COVERED,
      "the budget must stay bounded, not chase an unbounded horizon"
    );
  });

  it("still terminates well short of the runaway this ticket was filed for", () => {
    assert.ok(
      SESSION_MISSING_MAX_RETRY_AGE_MS < RUNAWAY_RETRY_SPAN_MS,
      "the budget must stay bounded, not merely larger"
    );
  });
});

describe("ISS-5789 session_missing is bounded by row age, not by the shared attempt counter", () => {
  it("defers while the horizon holds, however many transient attempts preceded it", async () => {
    const source = new FakeSource(
      part(),
      BEYOND_EVERY_BUDGET
    ).withPermanentAttemptCount(BEYOND_EVERY_BUDGET);
    const service = sessionMissingService(
      source,
      SESSION_MISSING_HORIZON_INTACT_AT
    );

    await service.syncOnce();

    assert.equal(
      source.deadLetterCalls,
      0,
      "an outage's own retries must not strand a part on its first session_missing"
    );
    assert.equal(source.entries.length, 1);
  });

  it("dead-letters once the part has outlived the horizon", async () => {
    const source = new FakeSource(part(), BEYOND_EVERY_BUDGET);
    const service = sessionMissingService(
      source,
      SESSION_MISSING_HORIZON_SPENT_AT
    );

    await service.syncOnce();

    assert.equal(
      source.deadLetterCalls,
      1,
      "past the horizon the part must reach a terminal state"
    );
    assert.equal(source.entries.length, 0);
  });

  it("quarantines a part whose created_at cannot be read instead of deferring forever", async () => {
    const source = new FakeSource(
      part(),
      BEYOND_EVERY_BUDGET
    ).withPermanentAttemptCount(BEYOND_EVERY_BUDGET);
    source.createdAt = "not-a-timestamp";
    const service = sessionMissingService(
      source,
      SESSION_MISSING_HORIZON_INTACT_AT
    );

    await service.syncOnce();

    assert.equal(
      source.deadLetterCalls,
      1,
      "an unreadable created_at must reach a terminal state, not defer indefinitely"
    );
    assert.equal(
      source.entries.length,
      0,
      "the quarantined row must leave the pending queue so promotion can supersede it"
    );
    assert.equal(
      source.deadLetteredError,
      AgentComponentInvocationSyncLocalError.CorruptCreatedAt,
      "the row must name the corruption, not the ack reason that exposed it"
    );
  });

  it("ISS-6209: gives a FRESH unreadable row real retries before quarantining it", async () => {
    const source = new FakeSource(part());
    source.createdAt = "not-a-timestamp";
    const service = sessionMissingService(
      source,
      SESSION_MISSING_HORIZON_INTACT_AT
    );

    await service.syncOnce();

    assert.equal(
      source.deadLetterCalls,
      0,
      "an unreadable timestamp must not strand a part on its first session_missing"
    );
    assert.equal(
      source.entries.length,
      1,
      "the part stays queued for another attempt on the shared ladder"
    );
  });
});

function sessionMissingService(
  source: FakeSource,
  nowIso: string
): AgentComponentInvocationSyncService {
  return new AgentComponentInvocationSyncService({
    isReady: () => true,
    getSource: () => source,
    getComputeTargetId: () => "target-1",
    sendPart: (pending) =>
      Promise.resolve({
        kind: "ack" as const,
        ack: {
          accepted: false as const,
          protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
          externalGenerationId: pending.externalGenerationId,
          partIndex: pending.partIndex,
          partHash: pending.partHash,
          reason: AgentComponentInvocationSyncRejectReason.SessionMissing,
        },
      }),
    now: () => new Date(nowIso),
  });
}

const PARENT_RECOVERY_CYCLES_COVERED = 10;

const RUNAWAY_RETRY_SPAN_MS = 14 * 24 * 60 * 60 * 1000;
