import { beforeEach, describe, expect, it, vi } from "vitest";
import { analyticsReadMocks } from "@/__tests__/support/agent-sessions/analytics-read.test-mocks";
import {
  buildAgentSessionDbMock,
  buildAnalyticsSessionRecord,
  buildPersistedAgent,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";
import type { AnalyticsSessionRecord } from "./records";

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

function installAnalyticsDb(agents: unknown) {
  const reads = analyticsReadMocks({
    sessions: [
      buildAnalyticsSessionRecord(1, {
        agents,
      } as Partial<AnalyticsSessionRecord>),
    ],
  });
  installDb({
    sessionDetail: buildAgentSessionDbMock({
      findMany: reads.sessionDetailFindMany,
    }),
    $queryRaw: reads.queryRaw,
    artifactLink: {
      findFirst: vi.fn().mockResolvedValue({ id: "link-1" }),
    },
  });
}

function readAnalytics() {
  return agentSessionsService.getAnalytics({
    organizationId: "org-1",
    filters: {},
  });
}

describe("getAnalytics agent-roster completeness (ISS-6890, #5209 review)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("carries the shortfall beside a MIXED roster's partial agent-type counts", async () => {
    installAnalyticsDb([
      buildPersistedAgent({
        externalAgentId: "agent-1",
        subagentType: "reviewer",
        status: "completed",
      }),
      { externalAgentId: "agent-2", name: "" },
      buildPersistedAgent({
        externalAgentId: "agent-3",
        subagentType: "reviewer",
        status: "completed",
      }),
    ]);

    const analytics = await readAnalytics();

    expect(analytics.byAgentType).toEqual([
      expect.objectContaining({ agentType: "reviewer", count: 2 }),
    ]);
    expect(analytics.agentRosterIncomplete).toEqual({
      unreadableAgents: 1,
      affectedSessions: 1,
    });
  });

  it("carries an UNKNOWN shortfall when the whole stored roster is unreadable", async () => {
    installAnalyticsDb({ not: "an array" });

    const analytics = await readAnalytics();

    expect(analytics.byAgentType).toEqual([]);
    expect(analytics.agentRosterIncomplete).toEqual({
      unreadableAgents: null,
      affectedSessions: 1,
    });
  });

  it("OMITS the field from the response when every roster read whole", async () => {
    installAnalyticsDb([
      buildPersistedAgent({
        externalAgentId: "agent-1",
        subagentType: "reviewer",
        status: "completed",
      }),
    ]);

    const analytics = await readAnalytics();

    expect(analytics.byAgentType).toEqual([
      expect.objectContaining({ agentType: "reviewer", count: 1 }),
    ]);
    expect("agentRosterIncomplete" in analytics).toBe(false);
  });
});
