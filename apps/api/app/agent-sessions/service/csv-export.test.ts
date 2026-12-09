import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  installDb,
  SESSION_STARTED_AT,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";
import { compileSessionList } from "./session-list-compile";
import { SESSION_STATUS_RAW_ORDERING } from "./session-list-definition";
import { sessionListLegacyRequest } from "./session-list-legacy-request";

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

  it("exports zero-usage sessions with a fallback model row", async () => {
    installDb({
      $queryRaw: vi.fn().mockResolvedValue([{ id: "session-1" }]),
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            sessionStartedAt: SESSION_STARTED_AT,
            harness: "claude",
            model: "claude-sonnet-4",
            artifact: {
              createdBy: {
                id: "user-1",
                email: "<redacted-email>",
                firstName: "Ada",
                lastName: "Lovelace",
                avatarUrl: null,
                teamMemberships: [
                  {
                    team: {
                      name: "Platform",
                    },
                  },
                ],
              },
              project: {
                name: "Agent Platform",
              },
            },
            tokenUsageByModel: [],
          },
        ]),
      },
      organization: {
        findUnique: vi.fn().mockResolvedValue({ slug: "closedloop" }),
      },
    });

    await expect(
      agentSessionsService.findExportRows({
        organizationId: "org-1",
        filters: {},
      })
    ).resolves.toEqual({
      orgSlug: "closedloop",
      rows: [
        {
          date: "2026-05-20",
          user: "Ada Lovelace",
          team: "Platform",
          project: "Agent Platform",
          harnessType: "claude",
          model: "claude-sonnet-4",
          sessionCount: 1,
          inputTokens: 0,
          outputTokens: 0,
          cacheCreationTokens: 0,
          cacheReadTokens: 0,
          estimatedCost: 0,
        },
      ],
    });
  });
  it("hydrates the export in batches of 1000 and aggregates across them", async () => {
    const makeExportSession = (artifactId: string) => ({
      artifactId,
      sessionStartedAt: SESSION_STARTED_AT,
      harness: "claude",
      model: "claude-sonnet-4",
      artifact: {
        createdBy: {
          id: "user-1",
          email: "ada@example.com",
          firstName: "Ada",
          lastName: "Lovelace",
          avatarUrl: null,
          teamMemberships: [{ team: { name: "Platform" } }],
        },
        project: { name: "Agent Platform" },
      },
      tokenUsageByModel: [],
    });

    const ids = Array.from({ length: 1001 }, (_unused, index) => `s-${index}`);
    const findMany = vi
      .fn()
      .mockResolvedValueOnce(ids.slice(0, 1000).map(makeExportSession))
      .mockResolvedValueOnce([makeExportSession("s-1000")]);

    installDb({
      $queryRaw: vi.fn().mockResolvedValue(ids.map((id) => ({ id }))),
      sessionDetail: { findMany },
      organization: {
        findUnique: vi.fn().mockResolvedValue({ slug: "closedloop" }),
      },
    });

    const result = await agentSessionsService.findExportRows({
      organizationId: "org-1",
      filters: {},
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.sessionCount).toBe(1001);

    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[0]?.[0]?.where?.artifactId?.in).toHaveLength(
      1000
    );
    expect(findMany.mock.calls[1]?.[0]?.where).toEqual({
      artifactId: { in: ["s-1000"] },
      artifact: { is: { organizationId: "org-1" } },
    });
  });

  it("orders rows that tie on date, user and model the same whatever order the cohort's ids arrive in", async () => {
    const sessionInTeam = (team: string) => ({
      sessionStartedAt: SESSION_STARTED_AT,
      harness: "claude",
      model: "claude-sonnet-4",
      artifact: {
        createdBy: {
          id: "user-1",
          email: "ada@example.com",
          firstName: "Ada",
          lastName: "Lovelace",
          avatarUrl: null,
          teamMemberships: [{ team: { name: team } }],
        },
        project: { name: "Agent Platform" },
      },
      tokenUsageByModel: [],
    });
    const exportTeams = async (teams: string[]) => {
      installDb({
        $queryRaw: vi.fn().mockResolvedValue([{ id: "s-1" }, { id: "s-2" }]),
        sessionDetail: {
          findMany: vi.fn().mockResolvedValue(teams.map(sessionInTeam)),
        },
        organization: {
          findUnique: vi.fn().mockResolvedValue({ slug: "closedloop" }),
        },
      });
      const { rows } = await agentSessionsService.findExportRows({
        organizationId: "org-1",
        filters: {},
      });
      return rows.map((row) => row.team);
    };

    expect(await exportTeams(["Platform", "Infra"])).toEqual(
      await exportTeams(["Infra", "Platform"])
    );
  });

  it("windows the export on lastActivityAt, matching the Sessions table cohort", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    installDb({
      $queryRaw: queryRaw,
      organization: {
        findUnique: vi.fn().mockResolvedValue({ slug: "closedloop" }),
      },
    });

    const input = {
      organizationId: "org-1",
      filters: {
        startDate: "2026-05-01T00:00:00.000Z",
        endDate: "2026-05-31T23:59:59.999Z",
      },
    } as const;

    await agentSessionsService.findExportRows(input);

    const [statement] = queryRaw.mock.calls[0] ?? [];
    const table = compileSessionList(
      sessionListLegacyRequest(input.filters, {
        organizationId: input.organizationId,
        statusOrdering: SESSION_STATUS_RAW_ORDERING,
      }),
      new Date(),
      undefined
    );
    expect(statement.sql).toContain(table.whereSql.sql);
    expect(statement.values).toEqual(table.whereSql.values);

    expect(statement.sql).toContain("sd.last_activity_at");
    expect(statement.sql).not.toContain("sd.session_started_at");
  });
});
