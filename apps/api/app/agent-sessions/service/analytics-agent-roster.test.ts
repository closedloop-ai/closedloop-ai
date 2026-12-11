import { describe, expect, it } from "vitest";
import { buildPersistedAgent } from "@/__tests__/support/agent-sessions/service.test-harness";
import { aggregateByAgentType } from "./analytics-aggregation";
import type { AnalyticsSessionRecord } from "./records";

function jsonSession(agents: unknown): AnalyticsSessionRecord {
  return {
    artifactId: "session-1",
    agents,
    events: [],
  } as unknown as AnalyticsSessionRecord;
}

describe("aggregateByAgentType roster integrity (ISS-6890)", () => {
  it("still buckets the readable members of a session whose roster holds one unreadable member", () => {
    const breakdown = aggregateByAgentType([
      jsonSession([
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
      ]),
    ]);

    expect(breakdown.byAgentType).toEqual([
      expect.objectContaining({ agentType: "reviewer", count: 2 }),
    ]);
    expect(breakdown.integrity.agentRosterIncomplete).toEqual({
      unreadableAgents: 1,
      affectedSessions: 1,
    });
  });

  it("contributes nothing from a session whose roster is entirely unreadable, without dropping its siblings", () => {
    const breakdown = aggregateByAgentType([
      jsonSession([{ externalAgentId: "agent-2", name: "" }]),
      jsonSession([
        buildPersistedAgent({
          externalAgentId: "agent-9",
          subagentType: "planner",
          status: "completed",
        }),
      ]),
    ]);

    expect(breakdown.byAgentType).toEqual([
      expect.objectContaining({ agentType: "planner", count: 1 }),
    ]);
    expect(breakdown.integrity.agentRosterIncomplete).toEqual({
      unreadableAgents: 1,
      affectedSessions: 1,
    });
  });

  it("reports the population UNKNOWN when a session's stored roster is not a readable list", () => {
    const breakdown = aggregateByAgentType([
      jsonSession({ not: "an array" }),
      jsonSession([
        buildPersistedAgent({
          externalAgentId: "agent-9",
          subagentType: "planner",
          status: "completed",
        }),
      ]),
    ]);

    expect(breakdown.byAgentType).toEqual([
      expect.objectContaining({ agentType: "planner", count: 1 }),
    ]);
    expect(breakdown.integrity.agentRosterIncomplete).toEqual({
      unreadableAgents: null,
      affectedSessions: 1,
    });
  });

  it("keeps the population UNKNOWN once one blob is unreadable, however many partial rosters follow", () => {
    const breakdown = aggregateByAgentType([
      jsonSession({ not: "an array" }),
      jsonSession([
        buildPersistedAgent({ externalAgentId: "agent-1" }),
        { externalAgentId: "agent-2", name: "" },
      ]),
    ]);

    expect(breakdown.integrity.agentRosterIncomplete).toEqual({
      unreadableAgents: null,
      affectedSessions: 2,
    });
  });

  it("SUMS the countable losses across sessions rather than reporting only the first", () => {
    const breakdown = aggregateByAgentType([
      jsonSession([
        buildPersistedAgent({ externalAgentId: "agent-1" }),
        { externalAgentId: "bad-1", name: "" },
      ]),
      jsonSession([
        buildPersistedAgent({ externalAgentId: "agent-2" }),
        { externalAgentId: "bad-2", name: "" },
        { externalAgentId: "bad-3", name: "" },
      ]),
    ]);

    expect(breakdown.integrity.agentRosterIncomplete).toEqual({
      unreadableAgents: 3,
      affectedSessions: 2,
    });
  });

  it("OMITS the incompleteness field entirely when every roster in the population read whole", () => {
    const breakdown = aggregateByAgentType([
      jsonSession([
        buildPersistedAgent({
          externalAgentId: "agent-1",
          subagentType: "planner",
          status: "completed",
        }),
      ]),
    ]);

    expect(breakdown.byAgentType).toHaveLength(1);
    expect("agentRosterIncomplete" in breakdown.integrity).toBe(false);
  });
});
