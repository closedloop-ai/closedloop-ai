import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  SESSION_PR_PURPOSE_LABELS,
  SessionArtifactLinkKind,
  SessionPrPurpose,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  attributionReadMocks,
  buildAgentSessionDbMock,
  buildAttributionLensRecord,
  composedSqlOf,
  installDb,
  lowConfidenceBranch,
  referencedBranch,
  SessionReadStatement,
  sessionReadStatementOf,
  staleBranch,
  trustedBranch,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import {
  answerSessionSummaryStatement,
  type SessionSummarySqlFixtures,
  SessionSummaryStatement,
  sessionSummarySqlMock,
  sessionSummaryStatementOf,
} from "@/__tests__/support/agent-sessions/session-summary-sql.test-mocks";
import { usageOwnerGroupMocks } from "@/__tests__/support/agent-sessions/usage-owner-groups.test-mocks";
import { agentSessionsService } from "../service";
import type { SessionUsageInput } from "./records";
import {
  compileSessionSummaryCohorts,
  sessionSummaryCohortRecordRows,
  sessionSummaryCohortRecords,
} from "./session-summary-cohort";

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

describe("agentSessionsService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("splits usage summary costs by billingMode", async () => {
    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      $queryRaw: sessionSummarySqlMock({
        totals: {
          _count: { _all: 4 },
          _sum: {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 10,
            cacheWriteTokens: 5,
            estimatedCost: 1.5,
          },
          _min: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
          _max: { sessionStartedAt: new Date("2026-03-14T10:00:00.000Z") },
        },
        harness: [
          {
            harness: "claude",
            _count: { _all: 4 },
            _sum: {
              inputTokens: 100,
              outputTokens: 50,
              cacheReadTokens: 10,
              cacheWriteTokens: 5,
              estimatedCost: 1.5,
            },
          },
        ],
        repository: [
          {
            repositoryFullName: "acme/web",
            _count: { _all: 4 },
            _sum: {
              inputTokens: 100,
              outputTokens: 50,
              estimatedCost: 1.5,
              errorCount: 1,
            },
          },
          {
            repositoryFullName: null,
            _count: { _all: 1 },
            _sum: {
              inputTokens: 0,
              outputTokens: 0,
              estimatedCost: 0,
              errorCount: 0,
            },
          },
        ],
        costLedgers: [
          { billingMode: "pro", _sum: { estimatedCost: 0.625 } },
          { billingMode: "api", _sum: { estimatedCost: 0.375 } },
          { billingMode: null, _sum: { estimatedCost: 0.125 } },
          { billingMode: "unknown", _sum: { estimatedCost: 0.25 } },
        ],
        tokenUsageByModel: [
          {
            model: "claude-sonnet-4",
            _count: { _all: 4 },
            _sum: {
              inputTokens: 100,
              outputTokens: 50,
              cacheReadTokens: 10,
              cacheWriteTokens: 5,
              estimatedCost: 1.5,
            },
          },
        ],
      }),
      computeTarget: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "user-1",
            email: "ada@example.com",
            firstName: "Ada",
            lastName: "Lovelace",
            avatarUrl: null,
          },
        ]),
      },
    });

    await expect(
      agentSessionsService.getUsageSummary({
        organizationId: "org-1",
        filters: {},
      })
    ).resolves.toEqual(
      expect.objectContaining({
        totalEstimatedCost: 1.375,
        subscriptionEstimatedCost: 0.625,
        apiEstimatedCost: 0.75,
        earliestSessionAt: "2026-03-01T10:00:00.000Z",
        latestSessionAt: "2026-03-14T10:00:00.000Z",
        byRepository: [
          expect.objectContaining({
            repositoryFullName: "acme/web",
            sessionCount: 4,
            errorCount: 1,
          }),
        ],
      })
    );
  });

  it("keeps totalEstimatedCost === subscription + api even when the aggregate total drifts", async () => {
    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      $queryRaw: sessionSummarySqlMock({
        totals: {
          _count: { _all: 4 },
          _sum: {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 10,
            cacheWriteTokens: 5,
            estimatedCost: 9.99,
          },
          _min: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
          _max: { sessionStartedAt: new Date("2026-03-14T10:00:00.000Z") },
        },
        costLedgers: [
          { billingMode: "pro", _sum: { estimatedCost: 0.625 } },
          { billingMode: "api", _sum: { estimatedCost: 0.75 } },
        ],
      }),
      computeTarget: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    });

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    expect(summary.subscriptionEstimatedCost).toBe(0.625);
    expect(summary.apiEstimatedCost).toBe(0.75);
    expect(summary.totalEstimatedCost).toBe(
      summary.subscriptionEstimatedCost + summary.apiEstimatedCost
    );
    expect(summary.totalEstimatedCost).toBe(1.375);
  });

  it("summarizes usage across multiple organization members", async () => {
    const fixtures: SessionSummarySqlFixtures = {
      totals: {
        _count: { _all: 3 },
        _sum: {
          inputTokens: 75,
          outputTokens: 30,
          cacheReadTokens: 5,
          cacheWriteTokens: 2,
          estimatedCost: 1.25,
        },
        _min: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
        _max: { sessionStartedAt: new Date("2026-03-14T10:00:00.000Z") },
      },
      harness: [
        {
          harness: "claude",
          _count: { _all: 3 },
          _sum: {
            inputTokens: 75,
            outputTokens: 30,
            cacheReadTokens: 5,
            cacheWriteTokens: 2,
            estimatedCost: 1.25,
          },
        },
      ],
      tokenUsageByModel: [
        {
          model: "claude-sonnet-4",
          _count: { _all: 3 },
          _sum: {
            inputTokens: 75,
            outputTokens: 30,
            cacheReadTokens: 5,
            cacheWriteTokens: 2,
            estimatedCost: 1.25,
          },
        },
      ],
    };
    const owners = usageOwnerGroupMocks(
      [
        {
          userId: "user-1",
          _count: { _all: 1 },
          _sum: {
            inputTokens: 25,
            outputTokens: 10,
            cacheReadTokens: 2,
            cacheWriteTokens: 1,
            estimatedCost: 0.5,
          },
        },
        {
          userId: "user-2",
          _count: { _all: 2 },
          _sum: {
            inputTokens: 50,
            outputTokens: 20,
            cacheReadTokens: 3,
            cacheWriteTokens: 1,
            estimatedCost: 0.75,
          },
        },
      ],
      { queryRaw: (sql) => answerSessionSummaryStatement(fixtures, sql) }
    );
    const sessionDetail = buildAgentSessionDbMock();
    const computeTargetFindMany = vi.fn().mockResolvedValue([]);

    installDb({
      sessionDetail,
      $queryRaw: owners.queryRaw,
      computeTarget: {
        findMany: computeTargetFindMany,
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "user-1",
            email: "ada@example.com",
            firstName: "Ada",
            lastName: "Lovelace",
            avatarUrl: null,
          },
          {
            id: "user-2",
            email: "grace@example.com",
            firstName: "Grace",
            lastName: "Hopper",
            avatarUrl: null,
          },
        ]),
      },
    });

    const input = {
      organizationId: "org-1",
      filters: { quality: "substantive" as const },
    };
    await expect(agentSessionsService.getUsageSummary(input)).resolves.toEqual(
      expect.objectContaining({
        viewerScope: AgentSessionViewerScope.Organization,
        byUser: [
          expect.objectContaining({
            userId: "user-2",
            userName: "Grace Hopper",
            sessionCount: 2,
          }),
          expect.objectContaining({
            userId: "user-1",
            userName: "Ada Lovelace",
            sessionCount: 1,
          }),
        ],
      })
    );

    const summaryStatements = owners.queryRaw.mock.calls.flatMap(([sql]) => {
      const statementSql = statementSqlSchema.safeParse(sql);
      const statement = sessionSummaryStatementOf(sql);
      return statementSql.success && statement !== null
        ? [{ statement, ...statementSql.data }]
        : [];
    });
    expect(summaryStatements.map(({ statement }) => statement)).toEqual(
      expect.arrayContaining([
        SessionSummaryStatement.Totals,
        SessionSummaryStatement.Harness,
        SessionSummaryStatement.CostLedgers,
        SessionSummaryStatement.MergedCanonicals,
      ])
    );
    for (const { sql, values } of summaryStatements) {
      expect(values).toContain("org-1");
      expect(sql).toContain("sd.canonical_copy_id IS NULL");
      for (const arm of SUBSTANTIVE_SQL_ARMS) {
        expect(sql).toContain(arm);
      }
    }
    expect(computeTargetFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: "org-1",
          isCloudSentinel: false,
        },
      })
    );
    const { cohort } = await compileSessionSummaryCohorts(input);
    const deliveryMembership = composedSqlOf(
      sessionSummaryCohortRecords(cohort).containsSql(Prisma.sql`al.source_id`)
    );
    const probes = owners.queryRaw.mock.calls.flatMap(([sql]) => {
      const statement = composedSqlOf(sql);
      return statement &&
        sessionReadStatementOf(sql) === SessionReadStatement.DeliveryLinkProbe
        ? [statement]
        : [];
    });
    expect(probes).toHaveLength(1);
    expect(probes[0]?.sql).toContain(`AND ${deliveryMembership?.sql}`);
    expect(probes[0]?.sql).toContain("al.metadata ->> 'linkKind' = ?");
    expect(probes[0]?.values).toContain(SessionArtifactLinkKind.SessionBranch);
    expect(probes[0]?.values).toContain("org-1");
    for (const arm of SUBSTANTIVE_SQL_ARMS) {
      expect(probes[0]?.sql).toContain(arm);
    }
    expect(sessionDetail.findMany).not.toHaveBeenCalled();
  });
  it("excludes the cloud sentinel from the last-sync targets even with a userId filter (FEA-2923)", async () => {
    const computeTargetFindMany = vi.fn().mockResolvedValue([]);

    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      $queryRaw: sessionSummarySqlMock({
        totals: {
          _count: { _all: 0 },
          _sum: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            estimatedCost: 0,
          },
          _min: { sessionStartedAt: null },
          _max: { sessionStartedAt: null },
        },
      }),
      artifactLink: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      computeTarget: { findMany: computeTargetFindMany },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    });

    await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: { userId: "user-1" },
    });

    expect(computeTargetFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: "org-1",
          isCloudSentinel: false,
          userId: "user-1",
        },
      })
    );
  });
  it("splits attribution lenses by linked branches and trusted current PRs", async () => {
    const totals = {
      _count: { _all: 2 },
      _sum: {
        inputTokens: 390,
        outputTokens: 180,
        cacheReadTokens: 39,
        cacheWriteTokens: 18,
        estimatedCost: 3.9,
      },
      _min: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
      _max: { sessionStartedAt: new Date("2026-03-02T10:00:00.000Z") },
    };
    const attribution = attributionReadMocks([
      buildAttributionLensRecord({
        artifactId: "session-1",
        inputTokens: 300,
        outputTokens: 150,
        cacheReadTokens: 30,
        cacheWriteTokens: 15,
        estimatedCost: 3,
        branches: [
          trustedBranch("branch-1", "feature/a", 101),
          staleBranch("branch-2", "feature/b", 102),
        ],
      }),
      buildAttributionLensRecord({
        artifactId: "session-2",
        inputTokens: 90,
        outputTokens: 30,
        cacheReadTokens: 9,
        cacheWriteTokens: 3,
        estimatedCost: 0.9,
        branches: [
          trustedBranch("branch-1", "feature/a", 101),
          referencedBranch("branch-3", "feature/c", 103),
          lowConfidenceBranch("branch-4", "feature/d", 104),
        ],
      }),
    ]);

    const owners = usageOwnerGroupMocks(
      [{ userId: "user-1", _count: totals._count, _sum: totals._sum }],
      {
        queryRaw: (sql) =>
          attribution.answer(sql) ??
          answerSessionSummaryStatement({ totals }, sql),
      }
    );

    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      artifactLink: {
        findMany: attribution.artifactLinkFindMany,
      },
      artifact: {
        findMany: attribution.artifactFindMany,
      },
      $queryRaw: owners.queryRaw,
      computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "user-1",
            email: "ada@example.com",
            firstName: "Ada",
            lastName: "Lovelace",
            avatarUrl: null,
          },
        ]),
      },
    });

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    expect(summary.byUser).toEqual([
      expect.objectContaining({
        userId: "user-1",
        inputTokens: 390,
        estimatedCost: 3.9,
      }),
    ]);
    expect(summary.byBranch).toEqual([
      expect.objectContaining({
        branchArtifactId: "branch-1",
        sessionCount: 2,
        inputTokens: 180,
        estimatedCost: 1.8,
      }),
      expect.objectContaining({
        branchArtifactId: "branch-2",
        sessionCount: 1,
        inputTokens: 150,
        estimatedCost: 1.5,
      }),
      expect.objectContaining({
        branchArtifactId: "branch-3",
        sessionCount: 1,
        inputTokens: 30,
        estimatedCost: 0.3,
      }),
      expect.objectContaining({
        branchArtifactId: "branch-4",
        sessionCount: 1,
        inputTokens: 30,
        estimatedCost: 0.3,
      }),
    ]);
    expect(summary.byPr).toEqual([
      expect.objectContaining({
        repositoryFullName: "closedloop-ai/closedloop-ai",
        prNumber: 101,
        branchArtifactId: "branch-1",
        inputTokens: 180,
        estimatedCost: 1.8,
        purpose: SessionPrPurpose.Authored,
        purposeLabel: SESSION_PR_PURPOSE_LABELS[SessionPrPurpose.Authored],
      }),
      expect.objectContaining({
        prNumber: 103,
        estimatedCost: 0.3,
        purpose: SessionPrPurpose.Referenced,
        purposeLabel: SESSION_PR_PURPOSE_LABELS[SessionPrPurpose.Referenced],
      }),
      expect.objectContaining({
        prNumber: 104,
        estimatedCost: 0.3,
        purpose: SessionPrPurpose.Unknown,
        purposeLabel: SESSION_PR_PURPOSE_LABELS[SessionPrPurpose.Unknown],
      }),
    ]);
    expect(summary.byPr?.some((row) => row.prNumber === 102)).toBe(false);
    const linkStatements = owners.queryRaw.mock.calls.flatMap(([sql]) => {
      const statement = composedSqlOf(sql);
      return statement &&
        sessionReadStatementOf(sql) === SessionReadStatement.AttributionLinks
        ? [statement]
        : [];
    });
    expect(linkStatements).toHaveLength(1);
    expect(linkStatements[0]?.sql).toContain("al.metadata");
    const membershipSql = await cohortMembershipSqlOf({
      organizationId: "org-1",
      filters: {},
    });
    expect(linkStatements[0]?.sql).toContain(membershipSql);
  });
  it("rounds non-divisible N=3 attribution shares per lens row", async () => {
    const totals = {
      _count: { _all: 1 },
      _sum: {
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
        estimatedCost: 1,
      },
      _min: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
      _max: { sessionStartedAt: new Date("2026-03-01T10:00:00.000Z") },
    };
    const attribution = attributionReadMocks([
      buildAttributionLensRecord({
        artifactId: "session-remainder",
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
        estimatedCost: 1,
        branches: [
          trustedBranch("branch-1", "feature/a", 201),
          trustedBranch("branch-2", "feature/b", 202),
          trustedBranch("branch-3", "feature/c", 203),
        ],
      }),
    ]);

    const owners = usageOwnerGroupMocks(
      [{ userId: "user-1", _count: totals._count, _sum: totals._sum }],
      {
        queryRaw: (sql) =>
          attribution.answer(sql) ??
          answerSessionSummaryStatement({ totals }, sql),
      }
    );

    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      artifactLink: {
        findMany: attribution.artifactLinkFindMany,
      },
      artifact: {
        findMany: attribution.artifactFindMany,
      },
      $queryRaw: owners.queryRaw,
      computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "user-1",
            email: "ada@example.com",
            firstName: "Ada",
            lastName: "Lovelace",
            avatarUrl: null,
          },
        ]),
      },
    });

    const summary = await agentSessionsService.getUsageSummary({
      organizationId: "org-1",
      filters: {},
    });

    expect(summary.byUser).toEqual([
      expect.objectContaining({
        inputTokens: 100,
        estimatedCost: 1,
      }),
    ]);
    expect(summary.byBranch).toHaveLength(3);
    expect(summary.byBranch).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          branchArtifactId: "branch-1",
          inputTokens: 33,
          outputTokens: 17,
          cacheReadTokens: 3,
          cacheWriteTokens: 2,
          estimatedCost: 0.333_333,
        }),
        expect.objectContaining({
          branchArtifactId: "branch-2",
          inputTokens: 33,
          estimatedCost: 0.333_333,
        }),
        expect.objectContaining({
          branchArtifactId: "branch-3",
          inputTokens: 33,
          estimatedCost: 0.333_333,
        }),
      ])
    );
  });
  it("splits branch artifact session usage by distinct branch targets", async () => {
    const artifactFindFirst = vi.fn().mockResolvedValue({
      id: "branch-1",
      slug: "branch-one",
      branch: { artifactId: "branch-1" },
    });
    const attribution = attributionReadMocks(
      [
        buildAttributionLensRecord({
          artifactId: "session-1",
          inputTokens: 400,
          outputTokens: 200,
          cacheReadTokens: 40,
          cacheWriteTokens: 20,
          estimatedCost: 4,
          branches: [
            trustedBranch("branch-1", "feature/a", 101),
            referencedBranch("branch-2", "feature/b", 102),
          ],
        }),
      ],
      [{ sourceId: "session-1" }]
    );
    const tokenUsageFindMany = vi.fn().mockResolvedValue([
      {
        agentSessionId: "session-1",
        model: "gpt-5.5",
        inputTokens: 400,
        outputTokens: 200,
        cacheReadTokens: 40,
        cacheWriteTokens: 20,
        estimatedCost: 4,
      },
    ]);

    installDb({
      artifact: {
        findFirst: artifactFindFirst,
        findMany: attribution.artifactFindMany,
      },
      artifactLink: { findMany: attribution.artifactLinkFindMany },
      sessionDetail: buildAgentSessionDbMock(),
      $queryRaw: attribution.queryRaw,
      agentSessionTokenUsage: { findMany: tokenUsageFindMany },
    });

    await expect(
      agentSessionsService.getArtifactSessionUsage("org-1", "branch-1")
    ).resolves.toEqual({
      artifactId: "branch-1",
      artifactSlug: "branch-one",
      sessionCount: 1,
      inputTokens: 200,
      outputTokens: 100,
      cacheReadTokens: 20,
      cacheWriteTokens: 10,
      estimatedCostUsd: 2,
      byModel: [
        {
          model: "gpt-5.5",
          inputTokens: 200,
          outputTokens: 100,
          cacheReadTokens: 20,
          cacheWriteTokens: 10,
          estimatedCostUsd: 2,
        },
      ],
    });
  });
});

const statementSqlSchema = z.object({
  sql: z.string(),
  values: z.array(z.unknown()),
});

const SUBSTANTIVE_SQL_ARMS = [
  "COALESCE(sd.turns, 0) > 0",
  "sd.input_tokens > 0",
  "sd.output_tokens > 0",
  "sd.cache_read_tokens > 0",
  "sd.cache_write_tokens > 0",
  "sd.tool_use_count > 0",
  "sd.component_invocation_count > 0",
] as const;

async function cohortMembershipSqlOf(
  input: SessionUsageInput
): Promise<string | undefined> {
  const { cohort } = await compileSessionSummaryCohorts(input);
  return composedSqlOf(
    sessionSummaryCohortRecordRows(input.organizationId, cohort).whereSql
  )?.sql;
}
