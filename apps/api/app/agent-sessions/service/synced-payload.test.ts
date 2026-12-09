import { beforeEach, describe, expect, it, vi } from "vitest";
import { analyticsReadMocks } from "@/__tests__/support/agent-sessions/analytics-read.test-mocks";
import {
  buildAgentSessionDbMock,
  buildRepositoryGroupRow,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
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

describe("agentSessionsService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("narrows BigInt token counts above the int4 ceiling to JS numbers", async () => {
    const reads = analyticsReadMocks({
      repositoryGroups: [
        buildRepositoryGroupRow({
          repositoryFullName: "closedloop-ai/closedloop-ai",
          sessionCount: 1,
          inputTokens: 5_000_000_000n,
          outputTokens: 3_000_000_000n,
          estimatedCost: 0.25,
        }),
      ],
    });

    installDb({
      sessionDetail: buildAgentSessionDbMock(),
      $queryRaw: reads.queryRaw,
    });

    const analytics = await agentSessionsService.getAnalytics({
      organizationId: "org-1",
      filters: {},
    });

    expect(analytics.byRepository).toEqual([
      {
        repositoryFullName: "closedloop-ai/closedloop-ai",
        sessionCount: 1,
        inputTokens: 5_000_000_000,
        outputTokens: 3_000_000_000,
        estimatedCost: 0.25,
        errorCount: 0,
      },
    ]);
    expect(typeof analytics.byRepository[0]?.inputTokens).toBe("number");
  });
});
