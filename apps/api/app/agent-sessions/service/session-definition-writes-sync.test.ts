import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { MAX_SESSION_DEFINITION_WRITE_HASHES } from "@repo/api/src/types/session-definition-writes";
import { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDefaultAgentSessionEventMocks,
  buildDefaultAgentSessionMocks,
  buildSlugCounterMock,
  buildSyncedSession,
  installDb,
  persistedSessionDetail,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import { parseDesktopAgentSessionsPayload } from "@/lib/desktop-agent-sessions-schema";
import { agentSessionsService } from "../service";
import {
  DefinitionWriteHashDropReason,
  SessionSyncMetric,
} from "./session-sync-metrics";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const BATCH_ID = "0196f2df-5b7d-7e72-9e4c-8d8af9fba141";
const SESSION_ARTIFACT_ID = "persisted-session-1";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
const HASH_D = "d".repeat(64);
const SESSION_DEFINITION_WRITES_TABLE = '"session_definition_writes"';

function parseOne(extras: Record<string, unknown>) {
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: BATCH_ID,
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [buildSyncedSession(extras)],
  });
  if (!parsed.ok) {
    throw new Error(`payload rejected: ${parsed.reason}`);
  }
  return parsed.payload;
}

async function definitionWriteCallsFor(extras: Record<string, unknown>) {
  return (await definitionWriteEffectsFor(extras)).createMany;
}

async function definitionWriteEffectsFor(extras: Record<string, unknown>) {
  const createMany = vi.fn().mockResolvedValue({ count: 0 });
  const executeRaw = vi.fn().mockResolvedValue(0);
  installDb({
    computeTarget: {
      findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
      update: vi.fn().mockResolvedValue({ id: "target-1" }),
    },
    slugCounter: buildSlugCounterMock(),
    sessionDetail: buildDefaultAgentSessionMocks({
      upsert: vi
        .fn()
        .mockResolvedValue(persistedSessionDetail(SESSION_ARTIFACT_ID)),
    }),
    agentSessionEvent: buildDefaultAgentSessionEventMocks(),
    agentSessionTokenUsage: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    sessionDefinitionWrite: { createMany },
    $executeRaw: executeRaw,
  });
  await agentSessionsService.upsertSessions(
    { organizationId: "org-1", userId: "user-1", computeTargetId: "target-1" },
    parseOne(extras)
  );
  const writeTimeUpdates = executeRaw.mock.calls
    .map(([strings, ...values]) => Prisma.sql(strings, ...values))
    .filter((query) => query.sql.includes(SESSION_DEFINITION_WRITES_TABLE));
  return { createMany: createMany.mock.calls, writeTimeUpdates };
}

describe("session definition writes sync (ISS-14348)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("records each hash against the session's artifact, with no time when none was sent", async () => {
    const effects = await definitionWriteEffectsFor({
      definitionWriteHashes: [HASH_A, HASH_B],
    });
    expect(effects.createMany).toEqual([
      [
        {
          data: [
            {
              organizationId: "org-1",
              sessionId: SESSION_ARTIFACT_ID,
              definitionHash: HASH_A,
              writtenAt: null,
            },
            {
              organizationId: "org-1",
              sessionId: SESSION_ARTIFACT_ID,
              definitionHash: HASH_B,
              writtenAt: null,
            },
          ],
          skipDuplicates: true,
        },
      ],
    ]);
    expect(effects.writeTimeUpdates).toEqual([]);
  });

  it("stores a plausible recorded time and lowers a stored one, dropping implausible times", async () => {
    const recorded = "2026-11-01T10:00:00.000Z";
    const effects = await definitionWriteEffectsFor({
      definitionWriteHashes: [HASH_A, HASH_B, HASH_C, HASH_D],
      definitionWriteTimes: {
        [HASH_A]: recorded,
        [HASH_B]: "not a time",
        [HASH_C]: "2099-01-01T00:00:00.000Z",
        [HASH_D]: "2010-01-01T00:00:00.000Z",
      },
    });
    expect(
      effects.createMany[0]?.[0].data.map(
        (row: { definitionHash: string; writtenAt: Date | null }) => [
          row.definitionHash,
          row.writtenAt?.toISOString() ?? null,
        ]
      )
    ).toEqual([
      [HASH_A, recorded],
      [HASH_B, null],
      [HASH_C, null],
      [HASH_D, null],
    ]);
    expect(effects.writeTimeUpdates.map((query) => query.values)).toEqual([
      [HASH_A, recorded, SESSION_ARTIFACT_ID],
    ]);
  });

  it("drops a time map entry that is not a definition hash or not a string", () => {
    expect(
      parseOne({
        definitionWriteHashes: [HASH_A],
        definitionWriteTimes: { nope: "2026-11-01T10:00:00.000Z", [HASH_A]: 7 },
      }).sessions[0]?.definitionWriteTimes
    ).toBeUndefined();
    expect(
      parseOne({ definitionWriteHashes: [HASH_A], definitionWriteTimes: [] })
        .sessions[0]?.definitionWriteTimes
    ).toBeUndefined();
  });

  it("accepts an old-shape payload with no field and writes nothing for it", async () => {
    expect(parseOne({}).sessions[0]).not.toHaveProperty(
      "definitionWriteHashes"
    );
    expect(parseOne({}).sessions[0]).not.toHaveProperty("definitionWriteTimes");
    expect(await definitionWriteCallsFor({})).toEqual([]);
  });

  it.each([
    ["a non-array", "not-an-array"],
    ["null", null],
    ["an empty array", []],
  ])(
    "degrades %s to absent without rejecting the session",
    async (_label, value) => {
      const payload = parseOne({ definitionWriteHashes: value });
      expect(payload.sessions).toHaveLength(1);
      expect(payload.sessions[0]?.definitionWriteHashes).toBeUndefined();
      expect(
        await definitionWriteCallsFor({ definitionWriteHashes: value })
      ).toEqual([]);
      expect(hashDropEmissions()).toEqual([]);
    }
  );

  it("writes nothing for only malformed entries and reports each one dropped", async () => {
    const value = ["ABC", 7, "a".repeat(63)];
    expect(parseOne({ definitionWriteHashes: value }).sessions).toHaveLength(1);
    expect(
      await definitionWriteCallsFor({ definitionWriteHashes: value })
    ).toEqual([]);
    expect(hashDropEmissions()).toEqual([
      [DefinitionWriteHashDropReason.Malformed, 3],
    ]);
  });

  it("keeps the well-formed hashes, folds duplicates and caps the count, reporting what it dropped", async () => {
    expect(
      writtenHashes(
        await definitionWriteCallsFor({
          definitionWriteHashes: ["bad", HASH_A, HASH_A, HASH_B],
        })
      )
    ).toEqual([HASH_A, HASH_B]);
    expect(hashDropEmissions()).toEqual([
      [DefinitionWriteHashDropReason.Malformed, 1],
    ]);

    vi.clearAllMocks();
    const many = Array.from(
      { length: MAX_SESSION_DEFINITION_WRITE_HASHES + 1 },
      (_, index) => index.toString(16).padStart(64, "0")
    );
    expect(
      writtenHashes(
        await definitionWriteCallsFor({ definitionWriteHashes: many })
      )
    ).toEqual(many.slice(0, MAX_SESSION_DEFINITION_WRITE_HASHES));
    expect(hashDropEmissions()).toEqual([
      [DefinitionWriteHashDropReason.OverCap, 1],
    ]);
  });
});

function writtenHashes(
  calls: Awaited<ReturnType<typeof definitionWriteCallsFor>>
): string[] {
  return calls.flatMap(([args]) =>
    (args as { data: { definitionHash: string }[] }).data.map(
      (row) => row.definitionHash
    )
  );
}

function hashDropEmissions(): [unknown, unknown][] {
  return mocks.emitTelemetryMetric.mock.calls
    .map(
      ([emission]) =>
        emission as { metric: string; reason?: string; count: number }
    )
    .filter(
      (emission) =>
        emission.metric === SessionSyncMetric.DefinitionWriteHashDropped
    )
    .map((emission) => [emission.reason, emission.count]);
}
