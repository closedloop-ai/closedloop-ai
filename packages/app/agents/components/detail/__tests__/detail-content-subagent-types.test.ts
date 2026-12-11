import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { buildSessionDetailContent } from "../detail-content";

function tiedSubagentType(index: number): string {
  if (index < 3) {
    return "busiest";
  }
  if (index < 5) {
    return "second";
  }
  return `type-${index}`;
}

describe("buildOverviewStats subagent types (ISS-4677)", () => {
  function agent(
    overrides: Partial<AgentSessionDetail["agents"][number]>
  ): AgentSessionDetail["agents"][number] {
    return {
      externalAgentId: "agent-x",
      name: "Agent",
      status: "completed",
      type: "subagent",
      ...overrides,
    };
  }

  const mainAgent = agent({
    externalAgentId: "agent-main",
    name: "Main",
    parentExternalAgentId: null,
    subagentType: null,
    type: "main",
  });

  function overview(session: AgentSessionDetail) {
    return buildSessionDetailContent(session).overview;
  }

  it("excludes the session's own main agent so the tally reconciles with the Subagents metric", () => {
    const stats = overview(
      createAgentSessionDetailFixture({
        agentCount: 3,
        agents: [
          mainAgent,
          agent({
            externalAgentId: "agent-1",
            parentExternalAgentId: "agent-main",
            subagentType: "review",
          }),
          agent({
            externalAgentId: "agent-2",
            parentExternalAgentId: "agent-main",
            subagentType: "review",
          }),
        ],
      })
    );

    expect(stats.subagentTypes.map((entry) => entry.label)).toEqual(["review"]);
    expect(
      stats.subagentTypes.reduce((total, entry) => total + entry.count, 0)
    ).toBe(stats.subagents);
    expect(stats.subagentTypesOmitted).toBe(0);
  });

  it("renders no subagent types for a loaded session that ran none", () => {
    const stats = overview(
      createAgentSessionDetailFixture({ agentCount: 1, agents: [mainAgent] })
    );

    expect(stats.subagentTypes).toEqual([]);
    expect(stats.subagents).toBe(0);
    expect(stats.subagentTypesAvailable).toBe(true);
  });

  it("marks the tally unavailable when the agent rows have not arrived", () => {
    const stats = overview(
      createAgentSessionDetailFixture({ agentCount: 0, agents: [] })
    );

    expect(stats.subagentTypes).toEqual([]);
    expect(stats.subagentTypesAvailable).toBe(false);
    expect(stats.subagents).toBeNull();
  });

  it.each([
    ["rows absent", { agentCount: 0, agents: [] }],
    ["main agent only", { agentCount: 1, agents: [mainAgent] }],
    [
      "one subagent",
      {
        agentCount: 2,
        agents: [mainAgent, agent({ subagentType: "reviewer" })],
      },
    ],
  ])(
    "keeps the Subagents count and the types-availability flag consistent (%s)",
    (_label, overrides) => {
      const stats = overview(createAgentSessionDetailFixture(overrides));

      expect(stats.subagents === null).toBe(
        stats.subagentTypesAvailable === false
      );
    }
  );

  it("orders types by count desc with a stable tie-break and caps the list", () => {
    const stats = overview(
      createAgentSessionDetailFixture({
        agentCount: 13,
        agents: [
          mainAgent,
          ...Array.from({ length: 12 }, (_unused, index) =>
            agent({
              externalAgentId: `agent-${index}`,
              parentExternalAgentId: "agent-main",
              subagentType: tiedSubagentType(index),
            })
          ),
        ],
      })
    );

    expect(stats.subagentTypes).toHaveLength(8);
    expect(stats.subagentTypes.slice(0, 2)).toEqual([
      { count: 3, isCompaction: false, label: "busiest" },
      { count: 2, isCompaction: false, label: "second" },
    ]);
    expect(stats.subagentTypes.slice(2).map((entry) => entry.label)).toEqual([
      "type-10",
      "type-11",
      "type-5",
      "type-6",
      "type-7",
      "type-8",
    ]);
    const omitted = stats.subagentTypesOmitted ?? 0;
    expect(omitted).toBe(1);
    expect(stats.subagents).not.toBeNull();
    expect(
      stats.subagentTypes.reduce((total, entry) => total + entry.count, 0) +
        omitted
    ).toBeLessThanOrEqual(stats.subagents as number);
  });

  it("keeps an unparented non-main agent in the tally", () => {
    const stats = overview(
      createAgentSessionDetailFixture({
        agentCount: 2,
        agents: [
          mainAgent,
          agent({
            externalAgentId: "agent-orphan",
            name: "Compact conversation",
            parentExternalAgentId: null,
            subagentType: null,
            type: "compaction",
          }),
        ],
      })
    );

    expect(stats.subagentTypes).toEqual([
      { count: 1, isCompaction: true, label: "compaction" },
    ]);
    expect(
      stats.subagentTypes.reduce((total, entry) => total + entry.count, 0)
    ).toBe(stats.subagents);
  });

  it("derives the Subagents metric from the agent rows, not agentCount - 1", () => {
    const noRootRow = createAgentSessionDetailFixture({
      agentCount: 2,
      agents: [
        agent({
          externalAgentId: "agent-1",
          parentExternalAgentId: "agent-main",
          subagentType: "explorer",
        }),
        agent({
          externalAgentId: "agent-2",
          parentExternalAgentId: "agent-main",
          subagentType: "qa",
        }),
      ],
    });

    const stats = overview(noRootRow);
    expect(stats.subagents).toBe(2);
    expect(
      stats.subagentTypes.reduce((total, entry) => total + entry.count, 0)
    ).toBe(stats.subagents);
  });
});
