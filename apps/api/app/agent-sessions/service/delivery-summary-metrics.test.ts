import { GitHubPRState } from "@repo/api/src/types/github";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  buildAgentSessionDbMock,
  deliveryReadAnswers,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import {
  answerSessionSummaryStatement,
  SessionSummaryStatement,
  sessionSummarySqlMock,
  sessionSummaryStatementOf,
} from "@/__tests__/support/agent-sessions/session-summary-sql.test-mocks";
import { agentSessionsService } from "../service";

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

describe("agentSessionsService delivery summary metrics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns delivery metrics for a matched session set with merged PRs", async () => {
    function mergedPrLink(
      number: number,
      additions: number,
      deletions: number
    ) {
      return {
        targetId: `branch-${number}`,
        target: {
          branch: {
            currentPullRequestDetail: {
              number,
              prState: GitHubPRState.Merged,
              mergedAt: new Date("2026-03-10T10:00:00.000Z"),
              additions,
              deletions,
              isCurrent: true,
              repositoryFullName: "closedloop-ai/closedloop-ai",
              repository: { fullName: "closedloop-ai/closedloop-ai" },
            },
          },
        },
      };
    }
    function deliverySessionRecord(
      artifactId: string,
      estimatedCost: number,
      links: unknown[]
    ) {
      return {
        artifactId,
        sessionStartedAt: new Date("2026-03-01T10:00:00.000Z"),
        estimatedCost,
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
        artifact: { sourceLinks: links },
      };
    }

    installDb({
      sessionDetail: buildAgentSessionDbMock({
        findMany: vi
          .fn()
          .mockResolvedValue([
            deliverySessionRecord("session-1", 1, [mergedPrLink(11, 600, 400)]),
            deliverySessionRecord("session-2", 1, [
              mergedPrLink(12, 2000, 1000),
            ]),
          ]),
      }),
      $queryRaw: sessionSummarySqlMock(
        {
          totals: {
            _count: { _all: 2 },
            _sum: {
              inputTokens: 200,
              outputTokens: 100,
              cacheReadTokens: 20,
              cacheWriteTokens: 10,
              estimatedCost: 2,
            },
            _min: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
            _max: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
          },
          costLedgers: [
            {
              billingMode: "api",
              _sum: { estimatedCost: 2 },
            },
          ],
        },
        linkedDeliveryReads(["pr-11", "pr-12"])
      ),
      pullRequestDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            mergedPrRow(
              { number: 11, branchArtifactId: "branch-11" },
              600,
              400
            ),
            mergedPrRow(
              { number: 12, branchArtifactId: "branch-12" },
              2000,
              1000
            ),
          ]),
      },
      artifactLink: deliveryArtifactLinkMock(),
      computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    expect(summary.mergedPrCount).toBe(2);
    expect(summary.medianPrSize).toBe(2000);
    expect(summary.mergedLocPerDollar).toBe(2000);
    expect(summary.mergedKlocPerDollar).toBe(2);
  });
  it("uses total estimated cost for LOC/$ when all cost is subscription-covered", async () => {
    installDb({
      sessionDetail: buildAgentSessionDbMock({
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "session-1",
            sessionStartedAt: new Date("2026-03-01T10:00:00.000Z"),
            estimatedCost: 2,
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 10,
            cacheWriteTokens: 5,
            artifact: {
              sourceLinks: [
                {
                  targetId: "branch-1",
                  target: {
                    branch: {
                      currentPullRequestDetail: {
                        number: 1,
                        prState: GitHubPRState.Merged,
                        mergedAt: new Date("2026-03-10T10:00:00.000Z"),
                        additions: 600,
                        deletions: 400,
                        isCurrent: true,
                        repositoryFullName: "closedloop-ai/closedloop-ai",
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
                  },
                },
              ],
            },
          },
        ]),
      }),
      $queryRaw: sessionSummarySqlMock(
        {
          totals: {
            _count: { _all: 1 },
            _sum: {
              inputTokens: 100,
              outputTokens: 50,
              cacheReadTokens: 10,
              cacheWriteTokens: 5,
              estimatedCost: 2,
            },
            _min: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
            _max: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
          },
          costLedgers: [
            {
              billingMode: "max_20x",
              _sum: { estimatedCost: 2 },
            },
          ],
        },
        linkedDeliveryReads(["pr-1"])
      ),
      pullRequestDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            mergedPrRow({ number: 1, branchArtifactId: "branch-1" }, 600, 400),
          ]),
      },
      artifactLink: deliveryArtifactLinkMock(),
      computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    expect(summary.subscriptionEstimatedCost).toBe(2);
    expect(summary.apiEstimatedCost).toBe(0);
    expect(summary.totalEstimatedCost).toBe(2);
    expect(summary.mergedPrCount).toBe(1);
    expect(summary.medianPrSize).toBe(1000);
    expect(summary.mergedLocPerDollar).toBe(500);
    expect(summary.mergedKlocPerDollar).toBe(0.5);
  });
  it("nulls all three delivery metrics (incl. mergedPrCount) when no merged PRs are linked", async () => {
    installDb({
      sessionDetail: buildAgentSessionDbMock({
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "session-1",
            sessionStartedAt: new Date("2026-03-01T10:00:00.000Z"),
            estimatedCost: 1,
            inputTokens: 10,
            outputTokens: 5,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            artifact: {
              sourceLinks: [
                {
                  targetId: "branch-1",
                  target: {
                    branch: {
                      currentPullRequestDetail: {
                        number: 1,
                        prState: GitHubPRState.Open,
                        mergedAt: null,
                        additions: 100,
                        deletions: 50,
                        isCurrent: true,
                        repositoryFullName: "closedloop-ai/closedloop-ai",
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
                  },
                },
              ],
            },
          },
        ]),
      }),
      $queryRaw: sessionSummarySqlMock(
        {
          totals: {
            _count: { _all: 1 },
            _sum: {
              inputTokens: 10,
              outputTokens: 5,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              estimatedCost: 1,
            },
            _min: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
            _max: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
          },
        },
        linkedDeliveryReads([])
      ),
      pullRequestDetail: { findMany: vi.fn().mockResolvedValue([]) },
      artifactLink: deliveryArtifactLinkMock(),
      computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    expect(summary.mergedPrCount).toBeNull();
    expect(summary.medianPrSize).toBeNull();
    expect(summary.mergedLocPerDollar).toBeNull();
  });
  it("counts two null-repo merged PRs sharing #42 as 2, not deduped to 1", async () => {
    function nullRepoMergedPrLink(
      branchId: string,
      additions: number,
      deletions: number
    ) {
      return {
        targetId: branchId,
        target: {
          branch: {
            currentPullRequestDetail: {
              number: 42,
              prState: GitHubPRState.Merged,
              mergedAt: new Date("2026-03-10T10:00:00.000Z"),
              additions,
              deletions,
              isCurrent: true,
              repositoryFullName: null,
              repository: null,
            },
          },
        },
      };
    }

    installDb({
      sessionDetail: buildAgentSessionDbMock({
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "session-1",
            sessionStartedAt: new Date("2026-03-01T10:00:00.000Z"),
            estimatedCost: 1,
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 10,
            cacheWriteTokens: 5,
            artifact: {
              sourceLinks: [nullRepoMergedPrLink("branch-a", 600, 400)],
            },
          },
          {
            artifactId: "session-2",
            sessionStartedAt: new Date("2026-03-01T10:00:00.000Z"),
            estimatedCost: 1,
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 10,
            cacheWriteTokens: 5,
            artifact: {
              sourceLinks: [nullRepoMergedPrLink("branch-b", 2000, 1000)],
            },
          },
        ]),
      }),
      $queryRaw: sessionSummarySqlMock(
        {
          totals: {
            _count: { _all: 2 },
            _sum: {
              inputTokens: 200,
              outputTokens: 100,
              cacheReadTokens: 20,
              cacheWriteTokens: 10,
              estimatedCost: 2,
            },
            _min: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
            _max: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
          },
          costLedgers: [
            {
              billingMode: "api",
              _sum: { estimatedCost: 2 },
            },
          ],
        },
        linkedDeliveryReads(["pr-a", "pr-b"])
      ),
      pullRequestDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            mergedPrRow(
              { number: 42, branchArtifactId: "branch-a", repo: null },
              600,
              400
            ),
            mergedPrRow(
              { number: 42, branchArtifactId: "branch-b", repo: null },
              2000,
              1000
            ),
          ]),
      },
      artifactLink: deliveryArtifactLinkMock(),
      computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    expect(summary.mergedPrCount).toBe(2);
    expect(summary.medianPrSize).toBe(2000);
    expect(summary.mergedLocPerDollar).toBe(2000);
  });
});

describe("ISS-6398 — LOC/$ (merged) divides by in-window cost", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const WINDOW_START = "2026-03-01T00:00:00.000Z";
  const WINDOW_END = "2026-03-31T23:59:59.000Z";
  const IN_WINDOW_SUBSCRIPTION_COST = 5;
  const IN_WINDOW_METERED_COST = 1;
  const IN_WINDOW_UNKNOWN_COST = 3;
  const IN_WINDOW_TOTAL_COST =
    IN_WINDOW_SUBSCRIPTION_COST +
    IN_WINDOW_METERED_COST +
    IN_WINDOW_UNKNOWN_COST;
  const ALL_TIME_COST = 2000;

  function isDateWindowed(sql: unknown): boolean {
    const parsed = boundValuesSchema.safeParse(sql);
    const windowStartMs = Date.parse(WINDOW_START);
    return (
      parsed.success &&
      parsed.data.values.some((value) => boundTimeMs(value) === windowStartMs)
    );
  }

  it("divides merged lines by the in-window total estimated cost, not the all-time spend", async () => {
    const totals = {
      _count: { _all: 1 },
      _sum: {
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
        estimatedCost: IN_WINDOW_TOTAL_COST,
      },
      _min: { sessionStartedAt: new Date(WINDOW_START) },
      _max: { sessionStartedAt: new Date(WINDOW_START) },
    };
    const deliveryReads = linkedDeliveryReads(["pr-11", "pr-12"]);
    const queryRaw = vi.fn((sql: unknown) => {
      if (!isDateWindowed(sql)) {
        return Promise.resolve(
          answerSessionSummaryStatement(
            {
              totals,
              costLedgers: [
                {
                  billingMode: "api",
                  _sum: { estimatedCost: ALL_TIME_COST },
                },
              ],
            },
            sql,
            deliveryReads
          )
        );
      }
      return Promise.resolve(
        answerSessionSummaryStatement(
          {
            totals,
            costLedgers: [
              {
                billingMode: "max_20x",
                _sum: { estimatedCost: IN_WINDOW_SUBSCRIPTION_COST },
              },
              {
                billingMode: "api",
                _sum: { estimatedCost: IN_WINDOW_METERED_COST },
              },
              {
                billingMode: null,
                _sum: { estimatedCost: IN_WINDOW_UNKNOWN_COST },
              },
            ],
          },
          sql,
          deliveryReads
        )
      );
    });

    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      $queryRaw: queryRaw,
      pullRequestDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            mergedPrRow(
              { number: 11, branchArtifactId: "branch-11" },
              600,
              400
            ),
            mergedPrRow(
              { number: 12, branchArtifactId: "branch-12" },
              2000,
              1000
            ),
          ]),
      },
      artifactLink: deliveryArtifactLinkMock(),
      computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: { startDate: WINDOW_START, endDate: WINDOW_END },
    });

    expect(summary.mergedLocPerDollar).toBeCloseTo(4000 / IN_WINDOW_TOTAL_COST);
    expect(summary.totalEstimatedCost).toBe(IN_WINDOW_TOTAL_COST);
    expect(summary.apiEstimatedCost).toBe(
      IN_WINDOW_METERED_COST + IN_WINDOW_UNKNOWN_COST
    );
    expect(summary.meteredEstimatedCost).toBe(IN_WINDOW_METERED_COST);
    const costCalls = queryRaw.mock.calls.filter(
      ([sql]) =>
        sessionSummaryStatementOf(sql) === SessionSummaryStatement.CostLedgers
    );
    expect(costCalls.length).toBeGreaterThan(0);
    expect(costCalls.every(([sql]) => isDateWindowed(sql))).toBe(true);
  });
});

function mergedPrRow(
  pr: { number: number; branchArtifactId: string; repo?: string | null },
  additions: number,
  deletions: number
) {
  const repositoryFullName =
    pr.repo === undefined ? "closedloop-ai/closedloop-ai" : pr.repo;
  return {
    number: pr.number,
    prState: GitHubPRState.Merged,
    mergedAt: new Date("2026-03-10T10:00:00.000Z"),
    additions,
    deletions,
    isCurrent: true,
    repositoryFullName,
    repository: repositoryFullName ? { fullName: repositoryFullName } : null,
    branchArtifact: {
      id: pr.branchArtifactId,
      _count: { pullRequestDetails: 1 },
      targetLinks: [
        {
          metadata: repositoryFullName
            ? {
                linkKind: SessionArtifactLinkKind.SessionPr,
                repositoryFullName,
                prNumber: pr.number,
              }
            : { linkKind: SessionArtifactLinkKind.SessionPr },
        },
      ],
    },
  };
}

function linkedDeliveryReads(
  mergedPrIds: readonly string[]
): (sql: unknown) => unknown[] {
  const answer = deliveryReadAnswers({ linked: true, mergedPrIds });
  return (sql) => answer(sql) ?? [];
}

function deliveryArtifactLinkMock() {
  return {
    findMany: vi.fn().mockImplementation((args) =>
      Promise.resolve(
        (args.where.targetId?.in ?? []).map((targetId: string) => ({
          targetId,
          metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
        }))
      )
    ),
  };
}

const boundValuesSchema = z.object({ values: z.array(z.unknown()) });

function boundTimeMs(value: unknown): number | null {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
