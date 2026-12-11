import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { analyticsReadMocks } from "@/__tests__/support/agent-sessions/analytics-read.test-mocks";
import {
  buildAgentSessionDbMock,
  buildAnalyticsProjectAssignmentRecord,
  buildAnalyticsProjectSummaryRecord,
  buildAnalyticsSessionRecord,
  buildPersistedAgent,
  buildPersistedEvent,
  buildRepositoryGroupRow,
  composedSqlOf,
  installDb,
  SessionReadStatement,
  sessionReadStatementOf,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import {
  SessionSummaryStatement,
  sessionSummaryStatementOf,
} from "@/__tests__/support/agent-sessions/session-summary-sql.test-mocks";
import { agentSessionsService } from "../service";
import { ANALYTICS_QUERY_BATCH_SIZE } from "./query-builder";
import {
  compileSessionSummaryCohorts,
  sessionSummaryCohortRecordRows,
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

const ANALYTICS_READ_NAMES = [
  "attributionLinks",
  "projectAssignments",
  "repositoryGroups",
  "sessionPopulation",
] as const;

describe("agentSessionsService.getAnalytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("paginates analytics queries and counts tool coverage by session id", async () => {
    const repositoryGroups = [
      buildRepositoryGroupRow({
        repositoryFullName: "closedloop-ai/closedloop-electron",
        sessionCount: 1,
        inputTokens: 30,
        outputTokens: 15,
        estimatedCost: 0.75,
        errorCount: 2,
      }),
      buildRepositoryGroupRow({
        repositoryFullName: "closedloop-ai/closedloop-ai",
        sessionCount: 200,
        inputTokens: 2000,
        outputTokens: 1000,
        estimatedCost: 50,
        errorCount: 0,
      }),
      buildRepositoryGroupRow({
        repositoryFullName: null,
        sessionCount: 7,
        inputTokens: 70,
        outputTokens: 35,
        estimatedCost: 1.75,
        errorCount: 1,
      }),
    ];
    const sessionPageOne = Array.from({ length: 200 }, (_, index) =>
      buildAnalyticsSessionRecord(index + 1, {
        inputTokens: 10n,
        outputTokens: 5n,
        estimatedCost: 0.25,
      })
    );
    sessionPageOne[0] = buildAnalyticsSessionRecord(1, {
      inputTokens: 10n,
      outputTokens: 5n,
      estimatedCost: 0.25,
      agents: [
        buildPersistedAgent({
          type: "main",
          status: "completed",
          endedAt: "2026-05-20T17:01:00.000Z",
        }),
      ],
      events: [buildPersistedEvent()],
    });
    sessionPageOne[1] = buildAnalyticsSessionRecord(2, {
      inputTokens: 10n,
      outputTokens: 5n,
      estimatedCost: 0.25,
      agents: [
        buildPersistedAgent({
          externalAgentId: "agent-2",
          type: "worker",
          status: "failed",
          endedAt: "2026-05-20T17:02:00.000Z",
        }),
      ],
      events: [
        buildPersistedEvent({
          externalEventId: "event-2",
          eventType: "tool_failure",
        }),
      ],
    });
    const sessionPageTwo = [
      buildAnalyticsSessionRecord(201, {
        inputTokens: 30n,
        outputTokens: 15n,
        estimatedCost: 0.75,
        events: [
          buildPersistedEvent({
            externalEventId: "event-201",
            toolName: "Bash",
          }),
        ],
      }),
    ];
    const reads = analyticsReadMocks({
      sessions: [...sessionPageOne, ...sessionPageTwo],
      repositoryGroups,
      projectAssignments: [
        ...Array.from({ length: 200 }, (_unused, index) =>
          buildAnalyticsProjectAssignmentRecord(index + 1, "project-1")
        ),
        buildAnalyticsProjectAssignmentRecord(201, "project-2"),
      ],
    });
    const findMany = reads.sessionDetailFindMany;
    const projectFindMany = vi.fn().mockResolvedValue([
      buildAnalyticsProjectSummaryRecord(),
      buildAnalyticsProjectSummaryRecord({
        id: "project-2",
        name: "Desktop",
        slug: "desktop",
      }),
    ]);

    installDb({
      sessionDetail: buildAgentSessionDbMock({ findMany }),
      $queryRaw: reads.queryRaw,
      project: { findMany: projectFindMany },
      artifactLink: {
        findFirst: vi.fn().mockResolvedValue({ id: "link-1" }),
      },
    });

    await expect(
      agentSessionsService.getAnalytics({
        organizationId: "org-1",
        filters: {},
      })
    ).resolves.toEqual({
      viewerScope: AgentSessionViewerScope.Organization,
      byTool: [
        {
          toolName: "Read",
          invocationCount: 2,
          errorCount: 1,
          sessionCount: 2,
        },
        {
          toolName: "Bash",
          invocationCount: 1,
          errorCount: 0,
          sessionCount: 1,
        },
      ],
      byAgentType: [
        {
          agentType: "main",
          count: 1,
          successCount: 1,
          failedCount: 0,
          avgDurationMs: 60_000,
        },
        {
          agentType: "worker",
          count: 1,
          successCount: 0,
          failedCount: 1,
          avgDurationMs: 120_000,
        },
      ],
      byRepository: [
        {
          repositoryFullName: "closedloop-ai/closedloop-ai",
          sessionCount: 200,
          inputTokens: 2000,
          outputTokens: 1000,
          estimatedCost: 50,
          errorCount: 0,
        },
        {
          repositoryFullName: "closedloop-ai/closedloop-electron",
          sessionCount: 1,
          inputTokens: 30,
          outputTokens: 15,
          estimatedCost: 0.75,
          errorCount: 2,
        },
      ],
      byProject: [
        {
          projectId: "project-1",
          projectName: "Agent Platform",
          projectSlug: "agent-platform",
          sessionCount: 200,
          inputTokens: 2000,
          outputTokens: 1000,
          estimatedCost: 50,
        },
        {
          projectId: "project-2",
          projectName: "Desktop",
          projectSlug: "desktop",
          sessionCount: 1,
          inputTokens: 30,
          outputTokens: 15,
          estimatedCost: 0.75,
        },
      ],
    });

    const idStatements = reads.queryRaw.mock.calls.filter(
      ([sql]) =>
        sessionReadStatementOf(sql) ===
        SessionReadStatement.AnalyticsPopulationIds
    );
    expect(idStatements).toHaveLength(1);
    expect(findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          organizationId: "org-1",
          artifactId: {
            in: sessionPageOne.map((session) => session.artifactId),
          },
        },
      })
    );
    expect(sessionPageOne).toHaveLength(ANALYTICS_QUERY_BATCH_SIZE);
    expect(findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { organizationId: "org-1", artifactId: { in: ["session-201"] } },
        orderBy: { artifactId: "asc" },
      })
    );
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(
      reads.queryRaw.mock.calls.filter(
        ([sql]) =>
          sessionReadStatementOf(sql) ===
          SessionReadStatement.AnalyticsProjectAssignments
      )
    ).toHaveLength(1);
    expect(projectFindMany).toHaveBeenCalledTimes(1);
    const readPages = await Promise.all(
      findMany.mock.results.map((result) => result.value as Promise<unknown[]>)
    );
    expect(readPages.reduce((total, page) => total + page.length, 0)).toBe(201);
  });

  it("ISS-6823: builds the analytics repository breakdown with no session rows read", async () => {
    const repositoryGroups = [
      buildRepositoryGroupRow({
        repositoryFullName: "closedloop-ai/closedloop-ai",
        sessionCount: 3,
        inputTokens: 300,
        outputTokens: 150,
        estimatedCost: 4.5,
        errorCount: 2,
      }),
      buildRepositoryGroupRow({
        repositoryFullName: null,
        sessionCount: 9,
        inputTokens: 900,
        outputTokens: 450,
        estimatedCost: 12.5,
        errorCount: 4,
      }),
      buildRepositoryGroupRow({
        repositoryFullName: "",
        sessionCount: 5,
        inputTokens: 500,
        outputTokens: 250,
        estimatedCost: 6.25,
        errorCount: 3,
      }),
      buildRepositoryGroupRow({
        repositoryFullName: "closedloop-ai/closedloop-electron",
        sessionCount: 1,
        inputTokens: 30,
        outputTokens: 15,
        estimatedCost: 0.3,
        errorCount: null,
      }),
    ];
    const reads = analyticsReadMocks({ repositoryGroups });

    installDb({
      sessionDetail: buildAgentSessionDbMock({
        findMany: reads.sessionDetailFindMany,
      }),
      $queryRaw: reads.queryRaw,
    });

    const analytics = await agentSessionsService.getAnalytics({
      organizationId: "org-1",
      filters: {},
    });

    expect(analytics.byRepository).toEqual([
      {
        repositoryFullName: "closedloop-ai/closedloop-ai",
        sessionCount: 3,
        inputTokens: 300,
        outputTokens: 150,
        estimatedCost: 4.5,
        errorCount: 2,
      },
      {
        repositoryFullName: "closedloop-ai/closedloop-electron",
        sessionCount: 1,
        inputTokens: 30,
        outputTokens: 15,
        estimatedCost: 0.3,
        errorCount: 0,
      },
    ]);
    expect(analytics.byProject).toEqual([]);
    expect(
      reads.queryRaw.mock.calls.filter(
        ([sql]) =>
          sessionSummaryStatementOf(sql) === SessionSummaryStatement.Repository
      )
    ).toHaveLength(1);
  });

  it("ISS-6823: scopes the analytics project read to project-parented sessions", async () => {
    const reads = analyticsReadMocks();

    installDb({
      sessionDetail: buildAgentSessionDbMock({
        findMany: reads.sessionDetailFindMany,
      }),
      $queryRaw: reads.queryRaw,
    });

    const input = { organizationId: "org-1", filters: {} };
    await agentSessionsService.getAnalytics(input);

    const records = sessionSummaryCohortRecordRows(
      input.organizationId,
      (await compileSessionSummaryCohorts(input)).cohort
    );
    const projectReads = reads.queryRaw.mock.calls.flatMap(([sql]) => {
      const statement = composedSqlOf(sql);
      return statement &&
        sessionReadStatementOf(sql) ===
          SessionReadStatement.AnalyticsProjectAssignments
        ? [statement]
        : [];
    });
    expect(projectReads).toHaveLength(1);
    expect(projectReads[0]?.sql).toContain("AND a.project_id IS NOT NULL");
    expect(projectReads[0]?.sql).toContain(
      "JOIN artifacts a ON a.id = sd.artifact_id"
    );
    expect(projectReads[0]?.sql).toContain(
      `WHERE ${composedSqlOf(records.whereSql)?.sql}`
    );
    expect(projectReads[0]?.sql).toContain("AND a.organization_id = ?::uuid");
    expect(projectReads[0]?.values).toEqual([
      ...(composedSqlOf(records.whereSql)?.values ?? []),
      "org-1",
    ]);
  });

  it("ISS-9113: starts all four breakdown reads before any of them resolves", async () => {
    const startedBeforeRelease: string[] = [];
    let openBarrier = () => {};
    const barrier = new Promise<void>((resolve) => {
      openBarrier = resolve;
    });
    const holdUntilAllStarted = <T>(name: string, rows: T) =>
      vi.fn(async () => {
        startedBeforeRelease.push(name);
        if (startedBeforeRelease.length === ANALYTICS_READ_NAMES.length) {
          openBarrier();
        }
        await barrier;
        return rows;
      });

    const heldReads = {
      sessionPopulation: holdUntilAllStarted("sessionPopulation", []),
      repositoryGroups: holdUntilAllStarted("repositoryGroups", []),
      projectAssignments: holdUntilAllStarted("projectAssignments", []),
      attributionLinks: holdUntilAllStarted("attributionLinks", []),
    };
    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      $queryRaw: vi.fn((sql: unknown) => {
        const name = analyticsReadNameOf(sql);
        return name ? heldReads[name]() : Promise.resolve([]);
      }),
    });

    const pending = agentSessionsService.getAnalytics({
      organizationId: "org-1",
      filters: {},
    });
    await flushPendingReads();
    const started = [...startedBeforeRelease].sort();
    openBarrier();
    await expect(pending).resolves.toMatchObject({ byProject: [] });

    expect(started).toEqual([...ANALYTICS_READ_NAMES]);
  });
});

async function flushPendingReads(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function analyticsReadNameOf(
  sql: unknown
): (typeof ANALYTICS_READ_NAMES)[number] | null {
  if (sessionSummaryStatementOf(sql) === SessionSummaryStatement.Repository) {
    return "repositoryGroups";
  }
  switch (sessionReadStatementOf(sql)) {
    case SessionReadStatement.AnalyticsPopulationIds:
      return "sessionPopulation";
    case SessionReadStatement.AnalyticsProjectAssignments:
      return "projectAssignments";
    case SessionReadStatement.AttributionLinks:
      return "attributionLinks";
    default:
      return null;
  }
}
