import assert from "node:assert/strict";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS,
  AGENT_COMPONENT_INVOCATION_SYNC_TELEMETRY_PROTOCOL_VERSION,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, it } from "vitest";
import { AgentComponentInvocationSyncLocalError } from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import {
  loadReadyInvocationSyncOutboxParts,
  parseInvocationSyncPart,
} from "../src/main/database/invocation-sync-outbox-parts.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";

const SOURCE_KEY = "agent_sessions:target-1";
const NOW = "2026-08-03T18:00:00.000Z";
const UNSUPPORTED_VERSION =
  Math.max(...AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS) + 1;

type OutboxRow = {
  sourceKey: string;
  externalSessionId: string;
  externalGenerationId: string;
  partIndex: number;
  payload: unknown;
  attemptCount: number;
  permanentAttemptCount?: number | null;
  laneStalledSince?: string | null;
  deadLetterRecoveryCount?: number | null;
  createdAt?: string;
};

type DeadLetterUpdate = {
  status: unknown;
  lastError: unknown;
  partIndexes: number[];
};

describe("invocation sync outbox ready-parts read", () => {
  it("returns a telemetry-carrying part instead of dead-lettering it", async () => {
    const harness = outboxHarness([
      outboxRow(
        0,
        part(AGENT_COMPONENT_INVOCATION_SYNC_TELEMETRY_PROTOCOL_VERSION)
      ),
    ]);

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      10
    );

    assert.equal(entries.length, 1);
    assert.equal(
      entries[0].part.protocolVersion,
      AGENT_COMPONENT_INVOCATION_SYNC_TELEMETRY_PROTOCOL_VERSION
    );
    assert.deepEqual(harness.deadLetters, []);
  });

  it("returns a telemetry-free part alongside a telemetry-carrying one", async () => {
    const harness = outboxHarness([
      outboxRow(0, part(AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION)),
      outboxRow(
        1,
        part(AGENT_COMPONENT_INVOCATION_SYNC_TELEMETRY_PROTOCOL_VERSION)
      ),
    ]);

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      10
    );

    assert.deepEqual(
      entries.map((entry) => entry.part.protocolVersion),
      [
        AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
        AGENT_COMPONENT_INVOCATION_SYNC_TELEMETRY_PROTOCOL_VERSION,
      ]
    );
    assert.deepEqual(harness.deadLetters, []);
  });

  it("defaults legacy null durability counters without changing the payload", async () => {
    const harness = outboxHarness([
      {
        ...outboxRow(0, part(AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION)),
        permanentAttemptCount: null,
        deadLetterRecoveryCount: null,
      },
    ]);

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      10
    );

    assert.equal(entries.length, 1);
    assert.equal(entries[0].attemptCount, 0);
    assert.equal(entries[0].permanentAttemptCount, 0);
    assert.equal(entries[0].deadLetterRecoveryCount, 0);
    assert.equal(entries[0].laneStalledSince, null);
    assert.deepEqual(harness.deadLetters, []);
  });

  it("dead-letters a row with malformed durability counters", async () => {
    const harness = outboxHarness([
      {
        ...outboxRow(0, part(AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION)),
        permanentAttemptCount: -1,
      },
    ]);

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      10
    );

    assert.deepEqual(entries, []);
    assert.equal(
      harness.deadLetters[0].lastError,
      AgentComponentInvocationSyncLocalError.InvalidPersistedDurabilityState
    );
  });

  it("still quarantines a version this build cannot interpret", async () => {
    const harness = outboxHarness([outboxRow(0, part(UNSUPPORTED_VERSION))]);

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      10
    );

    assert.deepEqual(entries, []);
    assert.equal(harness.deadLetters.length, 1);
    assert.deepEqual(harness.deadLetters[0].partIndexes, [0]);
    assert.equal(
      harness.deadLetters[0].lastError,
      AgentComponentInvocationSyncLocalError.InvalidPersistedPayload
    );
  });

  it("still quarantines a structurally corrupt row", async () => {
    const harness = outboxHarness([
      outboxRow(0, {
        ...part(AGENT_COMPONENT_INVOCATION_SYNC_TELEMETRY_PROTOCOL_VERSION),
        items: "not-an-array",
      }),
    ]);

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      10
    );

    assert.deepEqual(entries, []);
    assert.deepEqual(harness.deadLetters[0].partIndexes, [0]);
  });

  it("quarantines only the unreadable row in a mixed batch", async () => {
    const harness = outboxHarness([
      outboxRow(
        0,
        part(AGENT_COMPONENT_INVOCATION_SYNC_TELEMETRY_PROTOCOL_VERSION)
      ),
      outboxRow(1, part(UNSUPPORTED_VERSION)),
      outboxRow(2, part(AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION)),
    ]);

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      10
    );

    assert.deepEqual(
      entries.map((entry) => entry.part.partIndex),
      [0, 2]
    );
    assert.equal(harness.deadLetters.length, 1);
    assert.deepEqual(harness.deadLetters[0].partIndexes, [1]);
  });
});

describe("parseInvocationSyncPart", () => {
  it("accepts every protocol version this build can produce", () => {
    for (const version of AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS) {
      assert.equal(
        parseInvocationSyncPart(part(version))?.protocolVersion,
        version,
        `version ${version}`
      );
    }
  });

  it("rejects an unsupported, missing, or non-numeric version", () => {
    assert.equal(parseInvocationSyncPart(part(UNSUPPORTED_VERSION)), null);
    assert.equal(parseInvocationSyncPart(part(0)), null);
    assert.equal(
      parseInvocationSyncPart(
        part(String(AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION))
      ),
      null
    );
    assert.equal(parseInvocationSyncPart(part(undefined)), null);
  });

  it("rejects a non-object payload", () => {
    assert.equal(parseInvocationSyncPart(null), null);
    assert.equal(parseInvocationSyncPart([]), null);
    assert.equal(parseInvocationSyncPart("{}"), null);
  });
});

function part(protocolVersion: unknown): Record<string, unknown> {
  return {
    protocolVersion,
    externalSessionId: "session-1",
    externalGenerationId: "generation-1",
    sourceUpdatedAt: "2026-08-03T17:00:00.000Z",
    dataRevision: 1,
    sourceSequence: 1,
    partIndex: 0,
    partCount: 1,
    partHash: "a".repeat(64),
    items: [],
  };
}

function outboxRow(partIndex: number, payload: unknown): OutboxRow {
  return {
    sourceKey: SOURCE_KEY,
    externalSessionId: "session-1",
    externalGenerationId: "generation-1",
    partIndex,
    payload: { ...(payload as Record<string, unknown>), partIndex },
    attemptCount: 0,
  };
}

function outboxHarness(rows: OutboxRow[]): {
  prisma: Pick<DesktopPrisma, "read" | "write">;
  deadLetters: DeadLetterUpdate[];
} {
  const deadLetters: DeadLetterUpdate[] = [];
  const client = {
    $queryRawUnsafe: () =>
      Promise.resolve(
        rows.map(({ externalSessionId }) => ({ externalSessionId }))
      ),
    agentComponentInvocationSyncOutbox: {
      findMany: () => Promise.resolve(rows),
      updateMany: (args: {
        where: { OR: { partIndex: number }[] };
        data: { status: unknown; lastError: unknown };
      }) => {
        deadLetters.push({
          status: args.data.status,
          lastError: args.data.lastError,
          partIndexes: args.where.OR.map((row) => row.partIndex),
        });
        return Promise.resolve({ count: args.where.OR.length });
      },
    },
  };
  const prisma: Pick<DesktopPrisma, "read" | "write"> = {
    read: <T>(fn: (readClient: never) => Promise<T>): Promise<T> =>
      fn(client as never),
    write: <T>(fn: (writeClient: never) => Promise<T>): Promise<T> =>
      fn(client as never),
  };
  return { prisma, deadLetters };
}

describe("ISS-5973 ready-parts fairness", () => {
  const LIMIT = 10;
  const OLD_CREATED_AT = "2026-08-09T23:56:23.000Z";
  const NEW_CREATED_AT = "2026-08-11T01:02:39.000Z";

  function starvedQueue(): OutboxRow[] {
    const rows: OutboxRow[] = [];
    for (let index = 0; index < LIMIT + 2; index += 1) {
      rows.push({
        ...outboxRow(
          index,
          part(AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION)
        ),
        externalSessionId: "poisoned-session",
        attemptCount: 7,
        createdAt: OLD_CREATED_AT,
      });
    }
    for (let index = 0; index < LIMIT; index += 1) {
      rows.push({
        ...outboxRow(
          index,
          part(AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION)
        ),
        externalSessionId: "never-attempted-session",
        attemptCount: 0,
        createdAt: NEW_CREATED_AT,
      });
    }
    return rows;
  }

  it("selects never-attempted rows even when older retrying rows fill the window", async () => {
    const harness = queryingOutboxHarness(starvedQueue());

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      LIMIT
    );

    assert.equal(entries.length, LIMIT);
    const fresh = entries.filter((entry) => entry.attemptCount === 0);
    assert.ok(
      fresh.length > 0,
      "a never-attempted row was never selected — the older retrying cluster holds the whole window, which is the ISS-5973 stall"
    );
    assert.ok(
      entries.some((entry) => entry.attemptCount > 0),
      "the retrying rows lost their share of the window"
    );
  });

  it("returns each row at most once when the two reads overlap", async () => {
    const rows: OutboxRow[] = [];
    for (let index = 0; index < LIMIT; index += 1) {
      rows.push({
        ...outboxRow(
          index,
          part(AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION)
        ),
        attemptCount: 0,
        createdAt: NEW_CREATED_AT,
      });
    }
    const harness = queryingOutboxHarness(rows);

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      LIMIT
    );

    const identities = entries.map(
      (entry) => `${entry.part.externalGenerationId}#${entry.part.partIndex}`
    );
    assert.equal(
      new Set(identities).size,
      identities.length,
      "the same outbox row was returned twice in one tick"
    );
    assert.equal(entries.length, LIMIT);
  });

  it("never exceeds the caller's budget", async () => {
    const harness = queryingOutboxHarness(starvedQueue());

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      4
    );

    assert.equal(entries.length, 4);
  });

  it("fills the whole window from the FIFO head when nothing is never-attempted", async () => {
    const rows: OutboxRow[] = [];
    for (let index = 0; index < LIMIT + 5; index += 1) {
      rows.push({
        ...outboxRow(
          index,
          part(AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION)
        ),
        attemptCount: 3,
        createdAt: OLD_CREATED_AT,
      });
    }
    const harness = queryingOutboxHarness(rows);

    const entries = await loadReadyInvocationSyncOutboxParts(
      harness.prisma,
      SOURCE_KEY,
      NOW,
      LIMIT
    );

    assert.equal(
      entries.length,
      LIMIT,
      "the unused fairness reservation was not handed back to the FIFO half — steady-state retry throughput is halved"
    );
  });
});

function queryingOutboxHarness(rows: OutboxRow[]): {
  prisma: Pick<DesktopPrisma, "read" | "write">;
  deadLetters: DeadLetterUpdate[];
} {
  const deadLetters: DeadLetterUpdate[] = [];
  const client = {
    $queryRawUnsafe: () =>
      Promise.resolve(
        rows.map(({ externalSessionId }) => ({ externalSessionId }))
      ),
    agentComponentInvocationSyncOutbox: {
      findMany: (args: {
        where?: { attemptCount?: number; AND?: unknown[] };
        take?: number;
      }) => {
        const wanted = requiresNeverAttemptedAndRecovered(args.where)
          ? rows.filter(
              (row) =>
                row.attemptCount === 0 &&
                (row.deadLetterRecoveryCount === null ||
                  row.deadLetterRecoveryCount === undefined ||
                  row.deadLetterRecoveryCount === 0)
            )
          : rows;
        const ordered = [...wanted].sort((left, right) => {
          const byCreatedAt = String(left.createdAt).localeCompare(
            String(right.createdAt)
          );
          if (byCreatedAt !== 0) {
            return byCreatedAt;
          }
          return left.partIndex - right.partIndex;
        });
        return Promise.resolve(ordered.slice(0, args.take ?? ordered.length));
      },
      updateMany: (args: {
        where: { OR: { partIndex: number }[] };
        data: { status: unknown; lastError: unknown };
      }) => {
        deadLetters.push({
          status: args.data.status,
          lastError: args.data.lastError,
          partIndexes: args.where.OR.map((row) => row.partIndex),
        });
        return Promise.resolve({ count: args.where.OR.length });
      },
    },
  };
  const prisma: Pick<DesktopPrisma, "read" | "write"> = {
    read: <T>(fn: (readClient: never) => Promise<T>): Promise<T> =>
      fn(client as never),
    write: <T>(fn: (writeClient: never) => Promise<T>): Promise<T> =>
      fn(client as never),
  };
  return { prisma, deadLetters };
}

function requiresNeverAttemptedAndRecovered(
  input: { attemptCount?: number; AND?: unknown[] } = {}
): boolean {
  return (
    input.attemptCount === 0 ||
    input.AND?.some(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        "attemptCount" in entry &&
        entry.attemptCount === 0
    ) === true
  );
}
