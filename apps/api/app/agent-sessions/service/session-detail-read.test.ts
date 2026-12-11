import { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import { MonitoredSessionActivityEventKind } from "@repo/api/src/types/branch-activity-kind";
import { MonitoredTargetDisposition } from "@repo/api/src/types/monitored-activity-target";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import {
  METADATA_MESSAGES_TRUNCATED_KEY,
  sessionTranscriptMessagesTruncated,
} from "@repo/lib/session-trace/transcript";
import { turnItemCostBreakpointsMs } from "@repo/lib/sessions/agent-session-detail-projection";
import { log } from "@repo/observability/log";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  buildSessionDetailRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { queryRawWithTokenEventBuckets } from "@/__tests__/support/agent-sessions/token-event-buckets.test-fixtures";
import { readLogicalSessionExtraUsage } from "./logical-session-usage";
import {
  findAgentSessionDetail,
  projectAgentSessionDetail,
  readAgentSessionDetailInputs,
  SESSION_DETAIL_LOGICAL_USAGE_READ_FAILED_EVENT,
  SESSION_DETAIL_READ_BATCH_SIZE,
  SESSION_IDENTITY_READ_BATCH_SIZE,
} from "./session-detail-read";
import { toDetailTurnSource } from "./synced-payload";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("./logical-session-usage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./logical-session-usage")>()),
  readLogicalSessionExtraUsage: vi.fn(async () => new Map()),
}));

/**
 * ISS-9112: hydrating a Session detail used to be three queries PER session —
 * the stored row, its source artifact, and its transcript archive — so the
 * Branch merged trace paid three per linked session and nothing bounded the
 * total. The reads are keyed by session identity, so the whole set is now
 * resolved by a fixed number of queries whatever its size. ISS-13749 retired
 * the source-artifact read with the launch lineage, leaving the stored rows and
 * the transcript archive; the cases pin that it is not issued at all.
 *
 * The expected counts below are literals written from that contract, not
 * derived from the population or from the code under test. The population sizes
 * bracket the point: one session (the shape every existing caller uses) and a
 * branch-sized set, where the per-session shape would issue 120.
 *
 * The stored-row read is the one that stays chunked — its select carries
 * `events` bounded PER SESSION, so an unchunked `in` over an
 * unbounded population would materialize the whole corpus of relation rows at
 * once. Nothing is dropped; the chunk bounds memory, not the population.
 */

const ORGANIZATION_ID = "org-1";
const SOURCE_ARTIFACT_ID = "0196f2df-5b7d-7e72-9e4c-8d8af9fba0aa";
const SOURCE_LOOP_ID = "0199e7a2-0000-4000-a000-000000007229";

describe("readAgentSessionDetailInputs", () => {
  it.each([
    [1, 1],
    [40, 2],
  ])(
    "resolves a %i-session population in %i stored-row read(s) and one transcript read",
    async (populationSize, expectedStoredRowReads) => {
      const ids = Array.from(
        { length: populationSize },
        (_unused, index) => `session-${index}`
      );
      const sessionDetailFindMany = vi
        .fn()
        .mockImplementation(
          async ({ where }: { where: { artifactId: { in: string[] } } }) =>
            where.artifactId.in.map(sessionRecord)
        );
      const artifactFindMany = vi.fn().mockResolvedValue([]);
      const transcriptFindMany = vi.fn().mockResolvedValue([]);
      installDb({
        sessionDetail: { findMany: sessionDetailFindMany },
        artifact: { findMany: artifactFindMany },
        sessionTranscript: { findMany: transcriptFindMany },
      });

      const inputs = await readAgentSessionDetailInputs(
        { organizationId: ORGANIZATION_ID, ids },
        { includeActivitySegments: false, includeAuthoritativeCost: false }
      );

      expect(inputs.map((input) => input.record.artifactId)).toEqual(ids);
      expect(sessionDetailFindMany).toHaveBeenCalledTimes(
        expectedStoredRowReads
      );
      expect(artifactFindMany).not.toHaveBeenCalled();
      expect(transcriptFindMany).toHaveBeenCalledTimes(1);
    }
  );

  it("asks for every session's stored row under one org-scoped predicate", async () => {
    const sessionDetailFindMany = vi
      .fn()
      .mockResolvedValue([sessionRecord("session-0")]);
    installDb({
      sessionDetail: { findMany: sessionDetailFindMany },
      artifact: { findMany: vi.fn().mockResolvedValue([]) },
      sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
    });

    await readAgentSessionDetailInputs({
      organizationId: ORGANIZATION_ID,
      ids: ["session-0", "session-1", "session-0"],
    });

    expect(sessionDetailFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          artifactId: { in: ["session-0", "session-1"] },
          artifact: { is: { organizationId: ORGANIZATION_ID } },
        },
      })
    );
  });

  it("routes each session's transcript rows to that session", async () => {
    installDb({
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            sessionRecord("session-0"),
            sessionRecord("session-1"),
          ]),
      },
      artifact: { findMany: vi.fn().mockResolvedValue([]) },
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([transcriptRow("session-1", "main")]),
      },
    });

    const inputs = await readAgentSessionDetailInputs({
      organizationId: ORGANIZATION_ID,
      ids: ["session-0", "session-1"],
    });

    expect(
      inputs.map((input) => input.transcriptRows.map((row) => row.fileKey))
    ).toEqual([[], ["main"]]);
  });

  it("chunks the companion predicates, and still resolves every session", async () => {
    const populationSize = SESSION_IDENTITY_READ_BATCH_SIZE * 2 + 1;
    const ids = Array.from(
      { length: populationSize },
      (_unused, index) => `session-${index}`
    );
    const artifactFindMany = vi.fn().mockResolvedValue([]);
    const transcriptFindMany = vi.fn().mockResolvedValue([]);
    installDb({
      sessionDetail: {
        findMany: vi
          .fn()
          .mockImplementation(
            async ({ where }: { where: { artifactId: { in: string[] } } }) =>
              where.artifactId.in.map(sessionRecord)
          ),
      },
      artifact: { findMany: artifactFindMany },
      sessionTranscript: { findMany: transcriptFindMany },
    });

    const inputs = await readAgentSessionDetailInputs(
      { organizationId: ORGANIZATION_ID, ids },
      { includeActivitySegments: false, includeAuthoritativeCost: false }
    );

    expect(inputs.map((input) => input.record.artifactId)).toEqual(ids);
    const expectedChunks = Math.ceil(
      populationSize / SESSION_IDENTITY_READ_BATCH_SIZE
    );
    expect(transcriptFindMany).toHaveBeenCalledTimes(expectedChunks);
    expect(widestTranscriptPredicate(transcriptFindMany)).toBeLessThanOrEqual(
      SESSION_IDENTITY_READ_BATCH_SIZE
    );
    expect(artifactFindMany).not.toHaveBeenCalled();
  });

  it("abandons the remaining chunks when the caller aborts mid-read", async () => {
    const controller = new AbortController();
    const sessionDetailFindMany = vi.fn().mockImplementation(() => {
      controller.abort();
      return Promise.resolve([sessionRecord("session-0")]);
    });
    installDb({
      sessionDetail: { findMany: sessionDetailFindMany },
      artifact: { findMany: vi.fn().mockResolvedValue([]) },
      sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
    });

    await expect(
      readAgentSessionDetailInputs(
        {
          organizationId: ORGANIZATION_ID,
          ids: Array.from(
            { length: SESSION_DETAIL_READ_BATCH_SIZE * 3 },
            (_unused, index) => `session-${index}`
          ),
        },
        { signal: controller.signal }
      )
    ).rejects.toThrow();
    expect(sessionDetailFindMany).toHaveBeenCalledTimes(1);
  });

  it("serves the stored column", async () => {
    installDb({
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            sessionRecordWithStoredCost("session-0", 1.234_567),
          ]),
      },
      artifact: { findMany: vi.fn().mockResolvedValue([]) },
      sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const inputs = await readAgentSessionDetailInputs({
      organizationId: ORGANIZATION_ID,
      ids: ["session-0"],
    });

    expect(inputs[0]?.authoritativeCostUsd).toBe(1.234_567);
  });

  it("keeps a stored ZERO, which is a reported measurement and not an absence", async () => {
    installDb({
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([sessionRecordWithStoredCost("session-0", 0)]),
      },
      artifact: { findMany: vi.fn().mockResolvedValue([]) },
      sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const inputs = await readAgentSessionDetailInputs({
      organizationId: ORGANIZATION_ID,
      ids: ["session-0"],
    });

    expect(inputs[0]?.authoritativeCostUsd).toBe(0);
  });

  it("reports an empty column as unknown (ISS-12435)", async () => {
    installDb({
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([sessionRecordWithStoredCost("session-0", null)]),
      },
      artifact: { findMany: vi.fn().mockResolvedValue([]) },
      sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const inputs = await readAgentSessionDetailInputs({
      organizationId: ORGANIZATION_ID,
      ids: ["session-0"],
    });

    expect(inputs[0]?.authoritativeCostUsd).toBeNull();
  });

  it("reads nothing for an empty population", async () => {
    const sessionDetailFindMany = vi.fn().mockResolvedValue([]);
    installDb({ sessionDetail: { findMany: sessionDetailFindMany } });

    const inputs = await readAgentSessionDetailInputs({
      organizationId: ORGANIZATION_ID,
      ids: [],
    });

    expect(inputs).toEqual([]);
    expect(sessionDetailFindMany).not.toHaveBeenCalled();
  });
});

describe("findAgentSessionDetail untracked repositories (PLN-2061 M5)", () => {
  it("carries the session's untracked-repository targets", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([sessionRecord("session-0")]),
      },
      $queryRaw: vi.fn().mockResolvedValue([
        {
          id: "retained-1",
          after: {
            kind: ArtifactRefTargetKind.PullRequest,
            repositoryFullName: "prisma/prisma-engines",
            prNumber: 5860,
            url: "https://github.com/prisma/prisma-engines/pull/5860",
            eventKind: MonitoredSessionActivityEventKind.AgentAction,
            occurredAt: "2026-08-31T15:25:46.000Z",
            completeness: BranchActivityEvidenceCompleteness.Complete,
            disposition: MonitoredTargetDisposition.RepositoryOutOfScope,
          },
        },
      ]),
    });

    const detail = await findAgentSessionDetail({
      id: "session-0",
      organizationId: ORGANIZATION_ID,
    });

    expect(detail?.untrackedRepositoryTargets).toEqual([
      {
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: "prisma/prisma-engines",
        prNumber: 5860,
        url: "https://github.com/prisma/prisma-engines/pull/5860",
      },
    ]);
  });

  it("omits the key when the session has none", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([sessionRecord("session-0")]),
      },
    });

    const detail = await findAgentSessionDetail({
      id: "session-0",
      organizationId: ORGANIZATION_ID,
    });

    expect(detail).not.toBeNull();
    expect(detail ?? {}).not.toHaveProperty("untrackedRepositoryTargets");
  });

  it("still serves the session, without the key, when that read fails", async () => {
    const logError = vi.spyOn(log, "error").mockImplementation(() => undefined);
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([sessionRecord("session-0")]),
      },
      $queryRaw: queryRawWithTokenEventBuckets([], () =>
        Promise.reject(new Error("pool timeout"))
      ),
    });

    try {
      const detail = await findAgentSessionDetail({
        id: "session-0",
        organizationId: ORGANIZATION_ID,
      });

      expect(detail?.id).toBe("session-0");
      expect(detail ?? {}).not.toHaveProperty("untrackedRepositoryTargets");
    } finally {
      logError.mockRestore();
    }
  });
});

describe("findAgentSessionDetail merged-row usage (ISS-12817)", () => {
  it("serves the stored totals, and logs the failure, when the merged-row usage read fails", async () => {
    const logError = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const failure = new Error("pool timeout");
    vi.mocked(readLogicalSessionExtraUsage).mockRejectedValueOnce(failure);
    const record = sessionRecord("session-0");
    installDb({
      sessionDetail: { findMany: vi.fn().mockResolvedValue([record]) },
    });

    try {
      const detail = await findAgentSessionDetail({
        id: "session-0",
        organizationId: ORGANIZATION_ID,
      });

      expect(detail?.id).toBe("session-0");
      expect(Number(record.inputTokens)).toBeGreaterThan(0);
      expect(detail?.inputTokens).toBe(Number(record.inputTokens));
      expect(detail?.outputTokens).toBe(Number(record.outputTokens));
      expect(logError).toHaveBeenCalledWith(
        SESSION_DETAIL_LOGICAL_USAGE_READ_FAILED_EVENT,
        expect.objectContaining({
          organizationId: ORGANIZATION_ID,
          sessionId: "session-0",
        })
      );
    } finally {
      logError.mockRestore();
    }
  });
});

describe("findAgentSessionDetail metadata.messagesTruncated (ISS-12667)", () => {
  const cappedMessages = Array.from({ length: 100 }, () => ({
    role: "assistant",
    timestamp: "2026-06-15T10:00:00.000Z",
  }));

  it.each([
    ["serves a stored mark", { [METADATA_MESSAGES_TRUNCATED_KEY]: true }, true],
    ["serves a row stored before the key existed as uncut", {}, false],
  ])("%s", async (_name, extra, expected) => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            ...sessionRecord("session-0"),
            metadata: { messages: cappedMessages, ...extra },
          },
        ]),
      },
    });

    const detail = await findAgentSessionDetail({
      id: "session-0",
      organizationId: ORGANIZATION_ID,
    });

    expect(detail?.metadata?.messages).toHaveLength(100);
    expect(sessionTranscriptMessagesTruncated(detail?.metadata)).toBe(expected);
  });
});

describe("detail turn source (ISS-14591)", () => {
  it("cuts the bucket breakpoints from the turn source it hands the projection, plus the loaded tiling", async () => {
    const queryRaw = queryRawWithTokenEventBuckets([]);
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([sessionRecordWithTurns()]),
      },
      $queryRaw: queryRaw,
    });

    const [input] = await readAgentSessionDetailInputs({
      organizationId: ORGANIZATION_ID,
      ids: ["session-0"],
    });

    expect(input?.turnSource.turnInput.events.length).toBe(2);
    expect(bucketBreakpointsSent(queryRaw)).toEqual(
      [
        ...turnItemCostBreakpointsMs(
          input?.turnSource.turnInput ?? {
            events: [],
            agents: [],
          }
        ),
        TILING_START_MS,
        TILING_END_MS,
      ].map(BigInt)
    );
  });

  it("projects turn items from the input's turn source, not a re-derivation of the record", () => {
    const record = sessionRecordWithTurns();
    const input = {
      organizationId: ORGANIZATION_ID,
      record: record as unknown as Parameters<
        typeof projectAgentSessionDetail
      >[0]["record"],
      transcriptRows: [],
      tokenEventBuckets: [],
      authoritativeCostUsd: null,
    };

    const fromOwnSource = projectAgentSessionDetail({
      ...input,
      turnSource: toDetailTurnSource(input.record),
    });
    const fromEmptySource = projectAgentSessionDetail({
      ...input,
      turnSource: toDetailTurnSource({ ...input.record, events: [] }),
    });

    expect(fromOwnSource.turnItems?.length).toBeGreaterThan(0);
    expect(fromEmptySource.turnItems).toEqual([]);
  });
});

function sessionRecord(artifactId: string): Record<string, unknown> {
  return buildSessionDetailRecord({
    artifactId,
    externalSessionId: `external-${artifactId}`,
    sourceArtifactId: SOURCE_ARTIFACT_ID,
  });
}

function sessionRecordWithStoredCost(
  artifactId: string,
  storedCostUsd: number | null
): Record<string, unknown> {
  return {
    ...sessionRecord(artifactId),
    sourceLoopId: SOURCE_LOOP_ID,
    authoritativeCostUsd:
      storedCostUsd === null ? null : { toNumber: () => storedCostUsd },
  };
}

function widestTranscriptPredicate(
  transcriptFindMany: ReturnType<typeof vi.fn>
): number {
  return Math.max(
    ...transcriptFindMany.mock.calls.map(
      (call) => (call[0] as { where: { OR: unknown[] } }).where.OR.length
    )
  );
}

function transcriptRow(artifactId: string, fileKey: string) {
  return {
    fileKey,
    uploadStatus: "uploaded",
    uploadedAt: new Date("2026-05-20T17:05:00.000Z"),
    lastObservedAt: new Date("2026-05-20T17:05:00.000Z"),
    permanentFailureReason: null,
    computeTargetId: "target-1",
    externalSessionId: `external-${artifactId}`,
  };
}

const TILING_START_MS = Date.parse("2026-05-20T17:00:00.000Z");
const TILING_END_MS = Date.parse("2026-05-20T17:10:00.000Z");

function sessionRecordWithTurns(): Record<string, unknown> {
  return {
    ...sessionRecord("session-0"),
    events: [
      storedEvent("p1", "UserPromptSubmit", "2026-05-20T17:01:00.000Z"),
      storedEvent("t1", "PostToolUse", "2026-05-20T17:02:00.000Z"),
    ],
    activitySegmentRows: [
      {
        phase: "implement",
        startMs: BigInt(TILING_START_MS),
        endMs: BigInt(TILING_END_MS),
        confidence: 0.6,
        evidenceLayers: [],
        classifierVersion: 1,
        workItemRef: null,
        subagentId: null,
      },
    ],
  };
}

function storedEvent(
  externalEventId: string,
  eventType: string,
  createdAt: string
) {
  return {
    externalEventId,
    agentExternalId: null,
    eventType,
    toolName: eventType === "PostToolUse" ? "Bash" : null,
    eventCreatedAt: new Date(createdAt),
  };
}

const bucketQuerySchema = z.object({
  sql: z.string().includes("width_bucket("),
  values: z.array(z.unknown()),
});

/** The breakpoints the token-event bucket statement was sent. */
function bucketBreakpointsSent(queryRaw: ReturnType<typeof vi.fn>): bigint[] {
  const bucketQuery = queryRaw.mock.calls
    .map(([query]) => bucketQuerySchema.safeParse(query))
    .find((parsed) => parsed.success);
  const values = bucketQuery?.data?.values ?? [];
  return z
    .array(z.bigint())
    .parse(
      values.find(
        (value) => z.array(z.bigint()).nonempty().safeParse(value).success
      )
    );
}
