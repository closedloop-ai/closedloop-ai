import { describe, expect, it } from "vitest";
import type { AgentSessionUsageQuery } from "../validators";
import { penseroSessionPopulationIsWhole } from "./pensero-population-alignment";

describe("penseroSessionPopulationIsWhole", () => {
  it("is whole for a request carrying no filters", () => {
    expect(penseroSessionPopulationIsWhole(query({}))).toBe(true);
  });

  it.each([
    ["models", { models: ["claude-opus"] }],
    ["componentSlug", { componentSlug: "subagent::design-critic" }],
    ["userIds", { userIds: ["019c435c-9d43-747e-8d26-7b377f2c45c5"] }],
    ["repositories", { repositories: ["closedloop-ai/closedloop-ai"] }],
    ["statuses", { statuses: ["active"] }],
    ["status", { status: "active" }],
    ["harness", { harness: "claude-code" }],
    ["harnesses", { harnesses: ["codex"] }],
    ["quality", { quality: "substantive" }],
    ["teamId", { teamId: "019c435c-9d43-747e-8d26-7b377f2c45c6" }],
    ["projectIds", { projectIds: ["019c435c-9d43-747e-8d26-7b377f2c45c7"] }],
    ["prAssociation", { prAssociation: ["has_pr"] }],
    ["costBuckets", { costBuckets: ["high"] }],
    ["completedAfter", { completedAfter: "2026-09-01" }],
  ])("is NOT whole once %s narrows the population", (_name, filters) => {
    expect(
      penseroSessionPopulationIsWhole(
        query(filters as Partial<AgentSessionUsageQuery>)
      )
    ).toBe(false);
  });

  it("treats an EMPTY facet array as absent", () => {
    expect(
      penseroSessionPopulationIsWhole(
        query({ models: [], userIds: [], repositories: [] })
      )
    ).toBe(true);
  });

  it("ignores params that select no rows", () => {
    expect(
      penseroSessionPopulationIsWhole(
        query({
          comparison: "prior",
          search: "anything",
          viewerScope: "organization",
        } as Partial<AgentSessionUsageQuery>)
      )
    ).toBe(true);
  });
});

function query(filters: Partial<AgentSessionUsageQuery>) {
  return filters as AgentSessionUsageQuery;
}
