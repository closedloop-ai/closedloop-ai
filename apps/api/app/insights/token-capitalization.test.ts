import { InsightsPeriod } from "@closedloop-ai/loops-api/insights";
import { InsightsScope } from "@repo/api/src/types/insights";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchUsageGroups: vi.fn(),
  fetchProjects: vi.fn(),
  fetchActors: vi.fn(),
  fetchSessionShares: vi.fn(),
  fetchArtifacts: vi.fn(),
  sessionScopeSql: vi.fn(() => "SCOPE"),
}));

vi.mock("./token-capitalization-queries", () => ({
  fetchUsageGroups: mocks.fetchUsageGroups,
  fetchProjects: mocks.fetchProjects,
  fetchActors: mocks.fetchActors,
  fetchSessionShares: mocks.fetchSessionShares,
  fetchArtifacts: mocks.fetchArtifacts,
}));
vi.mock("./service/scope", () => ({
  sessionScopeSql: mocks.sessionScopeSql,
}));

const { fetchTokenCapitalization } = await import("./token-capitalization");

const CTX = {
  organizationId: "org-1",
  userId: "user-1",
  scope: InsightsScope.Org,
};
const NOW = new Date("2026-10-28T12:00:00.000Z");

function group(overrides: Record<string, unknown> = {}) {
  return {
    sessionId: "session-1",
    sessionName: "Build the ledger export",
    actorId: "user-1",
    projectId: "project-1",
    repositoryFullName: "acme/ledger",
    harness: "claude",
    model: "claude-opus-4",
    phase: "implementation",
    day: "2026-10-20",
    priced: true,
    firstEventAt: new Date("2026-10-20T09:00:00.000Z"),
    lastEventAt: new Date("2026-10-20T09:30:00.000Z"),
    eventCount: 4n,
    inputTokens: 1000n,
    outputTokens: 500n,
    cacheReadTokens: 200n,
    cacheWriteTokens: 100n,
    estimatedCost: { toNumber: () => 1.5 },
    ...overrides,
  };
}

describe("fetchTokenCapitalization", () => {
  beforeEach(() => {
    mocks.fetchUsageGroups.mockResolvedValue([
      group(),
      group({
        priced: false,
        estimatedCost: null,
        phase: null,
        day: "2026-10-21",
      }),
    ]);
    mocks.fetchProjects.mockResolvedValue([
      { id: "project-1", name: "Ledger", teamNames: ["Platform", "Infra"] },
    ]);
    mocks.fetchActors.mockResolvedValue([
      {
        id: "user-1",
        firstName: "Dana",
        lastName: "Whitaker",
        email: "d@x.io",
      },
    ]);
    mocks.fetchSessionShares.mockResolvedValue([]);
    mocks.fetchArtifacts.mockResolvedValue([]);
  });

  it("reads one half-open window and keys every follow-up read by org and returned ids", async () => {
    const result = await fetchTokenCapitalization(
      CTX,
      InsightsPeriod.Week,
      NOW
    );

    const start = new Date("2026-10-22T00:00:00.000Z");
    const end = new Date("2026-10-29T00:00:00.000Z");
    expect(mocks.sessionScopeSql).toHaveBeenCalledWith(CTX);
    expect(mocks.fetchUsageGroups).toHaveBeenCalledWith("SCOPE", start, end);
    expect(mocks.fetchProjects).toHaveBeenCalledWith(
      "org-1",
      ["project-1"],
      expect.any(Function)
    );
    expect(mocks.fetchActors).toHaveBeenCalledWith(
      "org-1",
      ["user-1"],
      expect.any(Function)
    );
    expect(mocks.fetchSessionShares).toHaveBeenCalledWith(
      "org-1",
      ["session-1"],
      start,
      end,
      expect.any(Function)
    );
    expect(result.windowStart).toBe(start.toISOString());
    expect(result.windowEnd).toBe(end.toISOString());
  });

  it("runs the sibling reads under one shared limiter", async () => {
    mocks.fetchSessionShares.mockResolvedValue([
      {
        sessionId: "session-1",
        artifactId: "artifact-1",
        provenTokens: 10n,
        estimatedTokens: 0n,
        lastAllocatedAt: NOW,
      },
    ]);
    await fetchTokenCapitalization(CTX, InsightsPeriod.Week, NOW);

    const limiters = [
      mocks.fetchProjects.mock.calls[0]?.[2],
      mocks.fetchActors.mock.calls[0]?.[2],
      mocks.fetchSessionShares.mock.calls[0]?.[4],
      mocks.fetchArtifacts.mock.calls[0]?.[2],
    ];
    expect(new Set(limiters).size).toBe(1);
    expect(limiters[0]).toBeTypeOf("function");
    expect(mocks.fetchArtifacts).toHaveBeenCalledWith(
      "org-1",
      ["artifact-1"],
      limiters[0]
    );
  });

  it("maps cost, actor and team without fabricating unknowns", async () => {
    const result = await fetchTokenCapitalization(
      CTX,
      InsightsPeriod.Week,
      NOW
    );

    expect(result.usage.map((row) => row.estimatedCostUsd)).toEqual([
      1.5,
      null,
    ]);
    expect(result.usage[0]).toMatchObject({
      actorName: "Dana Whitaker",
      eventCount: 4,
      inputTokens: 1000,
    });
    expect(new Set(result.usage.map((row) => row.id)).size).toBe(2);
    expect(result.projects).toEqual([
      { id: "project-1", name: "Ledger", teamName: null },
    ]);
  });
});
