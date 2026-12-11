import { BranchParticipationKind } from "@repo/api/src/types/branch";
import {
  ArtifactRefRelation,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import { CloudBranchNonMaterializationKind } from "@/app/branches/branch-write-eligibility";
import { BranchMaterializationStatus } from "./branch-links";
import {
  type BranchMaterializationRetryClaim,
  BranchMaterializationRetryState,
  enqueueBranchMaterializationRetriesTx,
  enqueueBranchMaterializationRetryTx,
  parseBranchMaterializationRetryAggregate,
} from "./branch-materialization-retry";
import { deleteBranchMaterializationRetriesForAggregatesTx } from "./branch-materialization-retry-delete";
import { drainBranchMaterializationRetries } from "./branch-materialization-retry-drain";
import {
  BranchMaterializationRetryTerminalReason,
  emitBranchMaterializationRetryEvent,
  isRevivableBranchMaterializationTerminalReason,
} from "./branch-materialization-retry-monitor";
import {
  BranchMaterializationRetryPolicy,
  BranchMaterializationRetryReason,
} from "./branch-materialization-retry-policy";
import type { BranchRefAggregate } from "./branch-ref-aggregate";

const { mockLogError, mockLogWarn, mockMaterialize, mockResolveAuthority } =
  vi.hoisted(() => ({
    mockLogError: vi.fn(),
    mockLogWarn: vi.fn(),
    mockMaterialize: vi.fn(),
    mockResolveAuthority: vi.fn(),
  }));

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/log", () => ({
  log: { error: mockLogError, info: vi.fn(), warn: mockLogWarn },
}));

vi.mock("./branch-links", () => ({
  BranchMaterializationStatus: {
    Materialized: "materialized",
    NotMaterialized: "not_materialized",
  },
  materializeSessionBranchAggregate: mockMaterialize,
}));

vi.mock("./branch-lifecycle-events", () => ({
  mergeBranchLifecycleEvents: (
    first: readonly unknown[] | undefined,
    second: readonly unknown[] | undefined
  ) => [...(first ?? []), ...(second ?? [])],
}));

vi.mock("./repository-authority", () => ({
  resolveRepositoryAuthorityByNames: mockResolveAuthority,
}));

const RETRY_AGGREGATE: BranchRefAggregate = {
  repositoryFullName: "acme/web",
  branchName: "feat/x",
  method: "git_commit",
  relation: ArtifactRefRelation.Created,
  observedAt: "2026-08-25T12:34:00.000Z",
  branchLifecycleEvents: [],
  directParticipation: BranchParticipationKind.Wrote,
  directParticipationMethod: "git_commit",
  directParticipationObservedAt: "2026-08-25T12:34:00.000Z",
};

const CLAIM: BranchMaterializationRetryClaim = {
  id: "retry-1",
  organizationId: "org-1",
  sourceArtifactId: "session-1",
  repositoryFullName: "acme/web",
  branchName: "feat/x",
  branchRef: RETRY_AGGREGATE,
  attempts: 1,
  claimGeneration: 7,
  createdAt: new Date("2026-08-25T12:00:00.000Z"),
  validationReason: null,
};

describe("Branch materialization retry state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.withDb.tx.mockReset();
    mockResolveAuthority.mockResolvedValue(new Map());
    mockMaterialize.mockResolvedValue({
      status: BranchMaterializationStatus.NotMaterialized,
      cause: CloudBranchNonMaterializationKind.AuthorityUnavailable,
    });
  });

  it("invalidates an active claim when enqueue merges stronger evidence", async () => {
    const tx = txForExistingRetry({
      state: BranchMaterializationRetryState.Claimed,
      reason: BranchMaterializationRetryReason.AuthorityUnavailable,
      attempts: 2,
    });

    const result = await enqueueBranchMaterializationRetryTx(asRetryTx(tx), {
      organizationId: "org-1",
      sourceArtifactId: "session-1",
      aggregate: RETRY_AGGREGATE,
      reason: BranchMaterializationRetryReason.AuthorityUnavailable,
    });

    const lockQuery = findQuery(tx.$queryRaw, "pg_advisory_xact_lock");
    const upsertQuery = findQuery(
      tx.$queryRaw,
      "INSERT INTO branch_materialization_retries"
    );
    expect(result).toEqual({ status: "already_scheduled", retryId: "retry-1" });
    expect(lockQuery?.values.map(boundCount)).toEqual([1, 1, 1, 1]);
    expect(upsertQuery?.sql).toContain("claimed_at = NULL");
    expect(upsertQuery?.sql).toContain(
      "claim_generation = branch_materialization_retries.claim_generation + EXCLUDED.claim_generation"
    );
    expect(upsertQuery?.values).toContain(
      BranchMaterializationRetryState.Pending
    );
    expect(upsertQuery?.values).toContain(1);
  });

  it("bulk enqueues the 500-ref sync contract with one lock/read/write chain", async () => {
    const aggregates = Array.from({ length: 500 }, (_, index) => ({
      ...RETRY_AGGREGATE,
      repositoryFullName: `acme/repo-${index}`,
      branchName: `feat/${index}`,
    }));
    const tx = txForBulkInsert(aggregates);

    const results = await enqueueBranchMaterializationRetriesTx(
      asRetryTx(tx),
      {
        organizationId: "org-1",
        sourceArtifactId: "session-1",
        aggregates,
      },
      new Date("2026-08-25T13:00:00.000Z")
    );

    expect(results).toHaveLength(500);
    expect(results.every((result) => result.status === "scheduled")).toBe(true);
    expect(findAllQueries(tx.$queryRaw, "pg_advisory_xact_lock")).toHaveLength(
      1
    );
    expect(findAllQueries(tx.$queryRaw, "FOR UPDATE OF retries")).toHaveLength(
      1
    );
    expect(
      findAllQueries(tx.$queryRaw, "INSERT INTO branch_materialization_retries")
    ).toHaveLength(1);
    const lockQuery = findQuery(tx.$queryRaw, "pg_advisory_xact_lock");
    const upsertQuery = findQuery(
      tx.$queryRaw,
      "INSERT INTO branch_materialization_retries"
    );
    expect(lockQuery?.values.map(boundCount)).toEqual([500, 500, 500, 500]);
    expect(
      upsertQuery?.values.some(
        (value) => typeof value === "string" && value.includes("\0")
      )
    ).toBe(false);
  });

  it("persists every retry JSONB PR identity past the retired 100 cap", async () => {
    const overCapAggregate: BranchRefAggregate = {
      ...RETRY_AGGREGATE,
      pullRequestObserved: true,
      branchRefObserved: false,
      prRefs: Array.from(
        { length: PAST_RETIRED_CAP_PR_REF_COUNT },
        (_, index) => ({
          repositoryFullName: "acme/web",
          prNumber: index + 1,
          relationTypes: [SessionPrRelationType.Created],
        })
      ),
    };
    const tx = txForBulkInsert([overCapAggregate]);

    await enqueueBranchMaterializationRetriesTx(
      asRetryTx(tx),
      {
        organizationId: "org-1",
        sourceArtifactId: "session-1",
        aggregates: [overCapAggregate],
      },
      new Date("2026-08-25T13:00:00.000Z")
    );

    const upsertQuery = findQuery(
      tx.$queryRaw,
      "INSERT INTO branch_materialization_retries"
    );
    const writtenAggregate = parseJsonObject(
      upsertQuery?.values[WRITE_BRANCH_REF_BIND_INDEX] as string
    );
    expect(writtenAggregate?.prRefs).toHaveLength(
      PAST_RETIRED_CAP_PR_REF_COUNT
    );
  });

  it("splits an over-ceiling deferred tail across statements and writes every row", async () => {
    const aggregates = Array.from(
      { length: OVER_CEILING_RETRY_ROWS },
      (_, index) => ({
        ...RETRY_AGGREGATE,
        repositoryFullName: `acme/repo-${String(index).padStart(6, "0")}`,
        branchName: `feat/${String(index).padStart(6, "0")}`,
      })
    );
    const tx = txForChunkedBulkInsert();

    const results = await enqueueBranchMaterializationRetriesTx(
      asRetryTx(tx),
      {
        organizationId: "org-1",
        sourceArtifactId: "session-1",
        aggregates,
      },
      new Date("2026-08-25T13:00:00.000Z")
    );

    expect(OVER_CEILING_RETRY_ROWS * WRITE_BINDS_PER_ROW).toBeGreaterThan(
      POSTGRES_MAX_BUILT_BIND_PARAMETERS
    );

    const statements = tx.$queryRaw.mock.calls.map(
      (call) => call[0] as SqlLike
    );
    for (const statement of statements) {
      expect(statement.values.length).toBeLessThanOrEqual(
        POSTGRES_MAX_BUILT_BIND_PARAMETERS
      );
    }
    expect(
      findAllQueries(tx.$queryRaw, "INSERT INTO branch_materialization_retries")
        .length
    ).toBeGreaterThan(1);

    expect(results).toHaveLength(OVER_CEILING_RETRY_ROWS);
    expect(results.every((result) => result.status === "scheduled")).toBe(true);
    const written = new Set(
      statements
        .filter((statement) =>
          statement.sql.includes("INSERT INTO branch_materialization_retries")
        )
        .flatMap((statement) => writtenIdentitiesOf(statement))
    );
    expect(written.size).toBe(OVER_CEILING_RETRY_ROWS);
    expect(written.has(retryIdentityKey(aggregates[0]))).toBe(true);
    expect(
      written.has(retryIdentityKey(aggregates[OVER_CEILING_RETRY_ROWS - 1]))
    ).toBe(true);
  });

  it.each([
    BranchMaterializationRetryTerminalReason.DefaultBranch,
    BranchMaterializationRetryTerminalReason.ConflictingAuthority,
  ])("revives a %s deferral once a later payload arrives", async (reason) => {
    const tx = txForExistingRetry({
      state: BranchMaterializationRetryState.Terminal,
      reason,
      attempts: 4,
    });

    const result = await enqueueBranchMaterializationRetryTx(asRetryTx(tx), {
      organizationId: "org-1",
      sourceArtifactId: "session-1",
      aggregate: RETRY_AGGREGATE,
      reason: BranchMaterializationRetryReason.AuthorityUnavailable,
    });

    const upsertQuery = findQuery(
      tx.$queryRaw,
      "INSERT INTO branch_materialization_retries"
    );
    expect(result).toEqual({ status: "revived", retryId: "retry-1" });
    expect(upsertQuery?.values[WRITE_STATE_BIND_INDEX]).toBe(
      BranchMaterializationRetryState.Pending
    );
    expect(upsertQuery?.values[WRITE_ATTEMPTS_BIND_INDEX]).toBe(0);
    expect(upsertQuery?.values[WRITE_CLAIM_GENERATION_BIND_INDEX]).toBe(1);
  });

  it.each([
    BranchMaterializationRetryTerminalReason.CorruptState,
    BranchMaterializationRetryTerminalReason.CrossOrganization,
    BranchMaterializationRetryTerminalReason.IdentityMismatch,
    BranchMaterializationRetryTerminalReason.SourceMissing,
  ])("does not revive a %s deferral on duplicate delivery", async (reason) => {
    const tx = txForExistingRetry({
      state: BranchMaterializationRetryState.Terminal,
      reason,
      attempts: 1,
    });

    const result = await enqueueBranchMaterializationRetryTx(asRetryTx(tx), {
      organizationId: "org-1",
      sourceArtifactId: "session-1",
      aggregate: RETRY_AGGREGATE,
      reason: BranchMaterializationRetryReason.AuthorityUnavailable,
    });

    expect(result).toEqual({ status: "already_scheduled", retryId: "retry-1" });
    expect(
      findQuery(tx.$queryRaw, "INSERT INTO branch_materialization_retries")
    ).toBeUndefined();
  });

  it("does not revive a terminal row whose reason column is unrecognized", async () => {
    const tx = txForExistingRetry({
      state: BranchMaterializationRetryState.Terminal,
      reason: "reason_from_a_future_deploy",
      attempts: 1,
    });

    const result = await enqueueBranchMaterializationRetryTx(asRetryTx(tx), {
      organizationId: "org-1",
      sourceArtifactId: "session-1",
      aggregate: RETRY_AGGREGATE,
      reason: BranchMaterializationRetryReason.AuthorityUnavailable,
    });

    expect(result).toEqual({ status: "already_scheduled", retryId: "retry-1" });
    expect(
      findQuery(tx.$queryRaw, "INSERT INTO branch_materialization_retries")
    ).toBeUndefined();
  });

  it("classifies every terminal reason in the closed vocabulary", () => {
    const classified = Object.values(
      BranchMaterializationRetryTerminalReason
    ).map((reason) => [
      reason,
      isRevivableBranchMaterializationTerminalReason(reason),
    ]);

    expect(Object.fromEntries(classified)).toEqual({
      [BranchMaterializationRetryTerminalReason.AttemptsExhausted]: true,
      [BranchMaterializationRetryTerminalReason.ConflictingAuthority]: true,
      [BranchMaterializationRetryTerminalReason.CorruptState]: false,
      [BranchMaterializationRetryTerminalReason.CrossOrganization]: false,
      [BranchMaterializationRetryTerminalReason.DefaultBranch]: true,
      [BranchMaterializationRetryTerminalReason.IdentityMismatch]: false,
      [BranchMaterializationRetryTerminalReason.NotPushed]: true,
      [BranchMaterializationRetryTerminalReason.SourceMissing]: false,
    });
  });
  it("materializes a revived default-branch deferral on the next drain", async () => {
    const enqueueTx = txForExistingRetry({
      state: BranchMaterializationRetryState.Terminal,
      reason: BranchMaterializationRetryTerminalReason.DefaultBranch,
      attempts: 4,
    });
    const revived = await enqueueBranchMaterializationRetryTx(
      asRetryTx(enqueueTx),
      {
        organizationId: "org-1",
        sourceArtifactId: "session-1",
        aggregate: RETRY_AGGREGATE,
        reason: BranchMaterializationRetryReason.AuthorityUnavailable,
      }
    );
    expect(revived).toEqual({ status: "revived", retryId: "retry-1" });

    const upsertQuery = findQuery(
      enqueueTx.$queryRaw,
      "INSERT INTO branch_materialization_retries"
    );
    const drainTx = txForDrain({
      claim: {
        ...CLAIM,
        attempts: upsertQuery?.values[WRITE_ATTEMPTS_BIND_INDEX] as number,
        branchRef: RETRY_AGGREGATE,
      },
      guardBranchRef: RETRY_AGGREGATE,
    });
    mocks.withDb.tx.mockImplementation((callback) => callback(drainTx));
    mockMaterialize.mockResolvedValue({
      status: BranchMaterializationStatus.Materialized,
      artifactId: "branch-1",
    });

    const summary = await drainBranchMaterializationRetries(
      new Date("2026-08-25T13:00:00.000Z"),
      1
    );

    expect(summary.succeeded).toBe(1);
    expect(summary.terminal).toBe(0);
    expect(
      findExecute(
        drainTx.$executeRaw,
        "DELETE FROM branch_materialization_retries"
      )
    ).toBeDefined();
  });

  it("keeps a revived deferral retryable when the original row outlived the horizon", async () => {
    const enqueueTx = txForExistingRetry({
      state: BranchMaterializationRetryState.Terminal,
      reason: BranchMaterializationRetryTerminalReason.DefaultBranch,
      attempts: 4,
      createdAt: new Date(
        REVIVAL_NOW.getTime() -
          BranchMaterializationRetryPolicy.MaxHorizonMs -
          DAY_MS
      ),
    });

    const revived = await enqueueBranchMaterializationRetryTx(
      asRetryTx(enqueueTx),
      {
        organizationId: "org-1",
        sourceArtifactId: "session-1",
        aggregate: RETRY_AGGREGATE,
        reason: BranchMaterializationRetryReason.AuthorityUnavailable,
      },
      REVIVAL_NOW
    );
    expect(revived).toEqual({ status: "revived", retryId: "retry-1" });

    const upsertQuery = findQuery(
      enqueueTx.$queryRaw,
      "INSERT INTO branch_materialization_retries"
    );
    const drainTx = txForDrain({
      claim: {
        ...CLAIM,
        createdAt: upsertQuery?.values[WRITE_CREATED_AT_BIND_INDEX] as Date,
        attempts:
          (upsertQuery?.values[WRITE_ATTEMPTS_BIND_INDEX] as number) + 1,
        branchRef: RETRY_AGGREGATE,
      },
      guardBranchRef: RETRY_AGGREGATE,
    });
    mocks.withDb.tx.mockImplementation((callback) => callback(drainTx));
    mockMaterialize.mockResolvedValue({
      status: BranchMaterializationStatus.NotMaterialized,
      cause: CloudBranchNonMaterializationKind.AuthorityUnavailable,
    });

    const summary = await drainBranchMaterializationRetries(REVIVAL_NOW, 1);

    expect(summary.rescheduled).toBe(1);
    expect(summary.deadLettered).toBe(0);
    const settle = findExecute(
      drainTx.$executeRaw,
      "UPDATE branch_materialization_retries"
    );
    expect(settle).toBeDefined();
    expect(settle?.values[SETTLE_STATE_BIND_INDEX]).toBe(
      BranchMaterializationRetryState.Pending
    );
    const nextAttemptAt = settle?.values[SETTLE_NEXT_ATTEMPT_AT_BIND_INDEX];
    expect(nextAttemptAt).toBeInstanceOf(Date);
    expect((nextAttemptAt as Date).getTime()).toBeGreaterThan(
      REVIVAL_NOW.getTime()
    );
  });

  it("rejects malformed persisted timestamps at the JSONB boundary", () => {
    expect(
      parseBranchMaterializationRetryAggregate({
        ...RETRY_AGGREGATE,
        pushedAt: "not-a-date",
      })
    ).toBeNull();
    expect(
      parseBranchMaterializationRetryAggregate({
        ...RETRY_AGGREGATE,
        branchLifecycleEvents: [{ kind: "branch_write", observedAt: "nope" }],
      })
    ).toBeNull();
  });

  it("preserves PR-head-only retry evidence at the JSONB boundary", () => {
    expect(
      parseBranchMaterializationRetryAggregate({
        ...RETRY_AGGREGATE,
        pullRequestObserved: true,
        branchRefObserved: false,
        prRefs: [
          {
            repositoryFullName: "acme/web",
            prNumber: 7,
            relationTypes: [SessionPrRelationType.Created],
          },
        ],
      })
    ).toMatchObject({
      pullRequestObserved: true,
      branchRefObserved: false,
      prRefs: [
        {
          repositoryFullName: "acme/web",
          prNumber: 7,
          relationTypes: [SessionPrRelationType.Created],
        },
      ],
    });
  });

  it("settles corrupt retry payloads before product-visible materialization", async () => {
    const tx = txForDrain({
      claim: {
        ...CLAIM,
        branchRef: { ...RETRY_AGGREGATE, repositoryFullName: "acme/other" },
      },
      guardBranchRef: { ...RETRY_AGGREGATE, repositoryFullName: "acme/other" },
    });
    mocks.withDb.tx.mockImplementation((callback) => callback(tx));

    const summary = await drainBranchMaterializationRetries(
      new Date("2026-08-25T13:00:00.000Z"),
      1
    );

    expect(summary.terminal).toBe(1);
    expect(summary.settled).toBe(1);
    expect(mockMaterialize).not.toHaveBeenCalled();
    const terminalQuery = findExecute(
      tx.$executeRaw,
      "UPDATE branch_materialization_retries"
    );
    expect(terminalQuery?.values).toContain(
      BranchMaterializationRetryTerminalReason.CorruptState
    );
  });

  it("settles PR-head retry payloads without exact PR refs as corrupt", async () => {
    const identitylessPrHeadRetry = {
      ...RETRY_AGGREGATE,
      pullRequestObserved: true,
      branchRefObserved: false,
    };
    const tx = txForDrain({
      claim: {
        ...CLAIM,
        branchRef: identitylessPrHeadRetry,
      },
      guardBranchRef: identitylessPrHeadRetry,
    });
    mocks.withDb.tx.mockImplementation((callback) => callback(tx));

    const summary = await drainBranchMaterializationRetries(
      new Date("2026-08-25T13:00:00.000Z"),
      1
    );

    expect(summary.terminal).toBe(1);
    expect(summary.settled).toBe(1);
    expect(mockMaterialize).not.toHaveBeenCalled();
    const terminalQuery = findExecute(
      tx.$executeRaw,
      "UPDATE branch_materialization_retries"
    );
    expect(terminalQuery?.values).toContain(
      BranchMaterializationRetryTerminalReason.CorruptState
    );
  });

  it("passes no project to Branch materialization (ISS-13778)", async () => {
    const tx = txForDrain({
      claim: CLAIM,
      guardBranchRef: RETRY_AGGREGATE,
    });
    mocks.withDb.tx.mockImplementation((callback) => callback(tx));
    mockMaterialize.mockResolvedValue({
      status: BranchMaterializationStatus.Materialized,
      artifactId: "branch-1",
    });

    const summary = await drainBranchMaterializationRetries(
      new Date("2026-08-25T13:00:00.000Z"),
      1
    );

    expect(summary.succeeded).toBe(1);
    expect(mockMaterialize).toHaveBeenCalledTimes(1);
    expect(mockMaterialize.mock.calls[0]?.[1]).not.toHaveProperty("projectId");
  });

  it("keeps the retry claim lock while writing Branch materialization links", async () => {
    let retryRowLockActive = false;
    const tx = txForDrain({
      claim: CLAIM,
      guardBranchRef: RETRY_AGGREGATE,
      onGuardRead: () => {
        retryRowLockActive = true;
      },
    });
    mocks.withDb.tx.mockImplementation(async (callback) => {
      try {
        return await callback(tx);
      } finally {
        retryRowLockActive = false;
      }
    });
    mockMaterialize.mockImplementation(() => {
      expect(retryRowLockActive).toBe(true);
      return {
        status: BranchMaterializationStatus.Materialized,
        artifactId: "branch-1",
      };
    });

    const summary = await drainBranchMaterializationRetries(
      new Date("2026-08-25T13:00:00.000Z"),
      1
    );

    expect(summary.succeeded).toBe(1);
  });

  it("dead-letters repeated unexpected claim failures at the retry cap", async () => {
    const tx = txForDrain({
      claim: {
        ...CLAIM,
        attempts: 8,
        branchRef: RETRY_AGGREGATE,
      },
      guardBranchRef: RETRY_AGGREGATE,
    });
    mocks.withDb.tx.mockImplementation((callback) => callback(tx));
    mockMaterialize.mockRejectedValue(new Error("boom"));

    const summary = await drainBranchMaterializationRetries(
      new Date("2026-08-25T13:00:00.000Z"),
      1
    );

    expect(summary.failed).toBe(1);
    expect(summary.deadLettered).toBe(1);
    expect(summary.settled).toBe(1);
  });

  it("clears matching retry rows after direct materialization writes the canonical link", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn().mockResolvedValue(1),
    };

    await deleteBranchMaterializationRetriesForAggregatesTx(asRetryTx(tx), {
      organizationId: "org-1",
      sourceArtifactId: "session-1",
      aggregates: [RETRY_AGGREGATE],
    });

    expect(findExecute(tx.$queryRaw, "pg_advisory_xact_lock")).toBeDefined();
    const [deleteStatement] = tx.$executeRaw.mock.calls[0] as [
      readonly string[],
    ];
    expect(deleteStatement.join("")).toContain(
      "DELETE FROM branch_materialization_retries"
    );
  });

  it("rejects invalid retry monitor outcome and reason pairings", () => {
    expect(
      emitBranchMaterializationRetryEvent({
        organizationId: "org-1",
        retryId: "retry-1",
        sourceArtifactId: "session-1",
        repositoryFullName: "acme/web",
        branchName: "feat/x",
        outcome: "queued",
        attempts: 0,
        reason: BranchMaterializationRetryTerminalReason.DefaultBranch,
      })
    ).toBe(false);
    expect(mockLogWarn).not.toHaveBeenCalled();
    expect(mockLogError).not.toHaveBeenCalled();
  });
});

function txForExistingRetry(input: {
  state: BranchMaterializationRetryState;
  reason: string | null;
  attempts: number;
  createdAt?: Date;
}) {
  const tx = {
    $queryRaw: vi.fn((query: SqlLike) => {
      if (query.sql.includes("pg_advisory_xact_lock")) {
        return Promise.resolve([]);
      }
      if (
        query.sql.includes("FROM branch_materialization_retries") &&
        query.sql.includes("FOR UPDATE OF retries")
      ) {
        return Promise.resolve([
          {
            retryId: "retry-1",
            organizationId: "org-1",
            sourceArtifactId: "session-1",
            repositoryFullName: "acme/web",
            branchName: "feat/x",
            branchRef: RETRY_AGGREGATE,
            state: input.state,
            reason: input.reason,
            attempts: input.attempts,
            nextAttemptAt: new Date("2026-08-25T13:01:00.000Z"),
            createdAt: input.createdAt ?? new Date("2026-08-25T12:00:00.000Z"),
          },
        ]);
      }
      if (query.sql.includes("INSERT INTO branch_materialization_retries")) {
        return Promise.resolve([
          {
            identityKey: retryIdentityKey(RETRY_AGGREGATE),
            retryId: "retry-1",
            organizationId: "org-1",
            sourceArtifactId: "session-1",
            repositoryFullName: "acme/web",
            branchName: "feat/x",
            attempts: query.values[WRITE_ATTEMPTS_BIND_INDEX],
            outcome: query.values[WRITE_OUTCOME_BIND_INDEX],
          },
        ]);
      }
      return Promise.resolve([]);
    }),
  };
  return tx;
}

const POSTGRES_MAX_BUILT_BIND_PARAMETERS = 32_767;

const WRITE_BINDS_PER_ROW = 15;

const WRITE_BRANCH_REF_BIND_INDEX = 6;
const WRITE_STATE_BIND_INDEX = 7;
const WRITE_ATTEMPTS_BIND_INDEX = 9;
const WRITE_CLAIM_GENERATION_BIND_INDEX = 11;
const WRITE_CREATED_AT_BIND_INDEX = 12;
const WRITE_OUTCOME_BIND_INDEX = 14;

const SETTLE_STATE_BIND_INDEX = 0;
const SETTLE_NEXT_ATTEMPT_AT_BIND_INDEX = 2;

const DAY_MS = 24 * 60 * 60 * 1000;
const REVIVAL_NOW = new Date("2026-08-25T13:00:00.000Z");

const OVER_CEILING_RETRY_ROWS = 2185;

function writtenIdentitiesOf(statement: SqlLike): string[] {
  const identities: string[] = [];
  for (
    let offset = 0;
    offset + WRITE_BINDS_PER_ROW <= statement.values.length;
    offset += WRITE_BINDS_PER_ROW
  ) {
    identities.push(
      JSON.stringify([
        "org-1",
        "session-1",
        statement.values[offset + 4],
        statement.values[offset + 5],
      ])
    );
  }
  return identities;
}

function txForChunkedBulkInsert() {
  const tx = {
    $queryRaw: vi.fn((query: SqlLike) => {
      if (!query.sql.includes("INSERT INTO branch_materialization_retries")) {
        return Promise.resolve([]);
      }
      return Promise.resolve(
        writtenIdentitiesOf(query).map((identityKey, index) => {
          const [, , repositoryFullName, branchName] = JSON.parse(
            identityKey
          ) as string[];
          return {
            identityKey,
            retryId: `retry-${index}`,
            organizationId: "org-1",
            sourceArtifactId: "session-1",
            repositoryFullName,
            branchName,
            attempts: 0,
            outcome: "scheduled",
          };
        })
      );
    }),
  };
  return tx;
}

function txForBulkInsert(aggregates: readonly BranchRefAggregate[]) {
  const tx = {
    $queryRaw: vi.fn((query: SqlLike) => {
      if (query.sql.includes("pg_advisory_xact_lock")) {
        return Promise.resolve([]);
      }
      if (
        query.sql.includes("FROM branch_materialization_retries") &&
        query.sql.includes("FOR UPDATE OF retries")
      ) {
        return Promise.resolve([]);
      }
      if (query.sql.includes("INSERT INTO branch_materialization_retries")) {
        return Promise.resolve(
          aggregates.map((aggregate, index) => ({
            identityKey: retryIdentityKey(aggregate),
            retryId: `retry-${index}`,
            organizationId: "org-1",
            sourceArtifactId: "session-1",
            repositoryFullName: aggregate.repositoryFullName,
            branchName: aggregate.branchName,
            attempts: 0,
            outcome: "scheduled",
          }))
        );
      }
      return Promise.resolve([]);
    }),
  };
  return tx;
}
function txForDrain(input: {
  claim: typeof CLAIM;
  guardBranchRef: unknown;
  onGuardRead?: () => void;
}) {
  let claimReturned = false;
  return {
    $queryRaw: vi.fn((query: SqlLike) => {
      if (query.sql.includes("WITH candidate")) {
        if (claimReturned) {
          return Promise.resolve([]);
        }
        claimReturned = true;
        return Promise.resolve([input.claim]);
      }
      if (query.sql.includes('AS "validationReason"')) {
        input.onGuardRead?.();
        return Promise.resolve([
          {
            validationReason: null,
            branchRef: input.guardBranchRef,
          },
        ]);
      }
      return Promise.resolve([]);
    }),
    $executeRaw: vi.fn().mockResolvedValue(1),
  };
}
function retryIdentityKey(aggregate: BranchRefAggregate): string {
  return JSON.stringify([
    "org-1",
    "session-1",
    aggregate.repositoryFullName,
    aggregate.branchName,
  ]);
}

function boundCount(column: unknown): number {
  return Array.isArray(column) ? column.length : -1;
}

function findQuery(mock: { mock: { calls: unknown[][] } }, marker: string) {
  return mock.mock.calls
    .map((call) => call[0] as SqlLike)
    .find((query) => query.sql.includes(marker));
}

function findAllQueries(
  mock: { mock: { calls: unknown[][] } },
  marker: string
) {
  return mock.mock.calls
    .map((call) => call[0] as SqlLike)
    .filter((query) => query.sql.includes(marker));
}

function findExecute(mock: { mock: { calls: unknown[][] } }, marker: string) {
  return mock.mock.calls
    .map((call) => call[0] as SqlLike)
    .find((query) => query.sql.includes(marker));
}

function parseJsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

type SqlLike = {
  sql: string;
  values: unknown[];
};

function asRetryTx(
  tx: unknown
): Parameters<typeof enqueueBranchMaterializationRetryTx>[0] {
  return tx as unknown as Parameters<
    typeof enqueueBranchMaterializationRetryTx
  >[0];
}

const PAST_RETIRED_CAP_PR_REF_COUNT = 150;
