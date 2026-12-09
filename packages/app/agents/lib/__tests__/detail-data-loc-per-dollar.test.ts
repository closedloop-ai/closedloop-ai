import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { describe, expect, it } from "vitest";
import { componentMetrics } from "../detail-data";

function makeDetail(
  overrides: Partial<AgentComponentDetail>
): AgentComponentDetail {
  return {
    id: "id",
    slug: "slug",
    name: "name",
    kind: AgentComponentKind.Subagent,
    invocations: 10,
    sessions: 3,
    locPerDollar: 2.5,
    branchesTab: [],
    ...overrides,
  } as AgentComponentDetail;
}

const hasKlocCard = (detail: AgentComponentDetail): boolean =>
  componentMetrics(detail).some((metric) => metric.key === "loc-per-dollar");

describe("componentMetrics LOC/$ gating (FEA-4052)", () => {
  it.each([AgentComponentKind.Subagent])(
    "shows the LOC/$ card for verifiable kind %s",
    (kind) => {
      expect(hasKlocCard(makeDetail({ kind, locPerDollar: 2.5 }))).toBe(true);
    }
  );

  it.each([
    AgentComponentKind.Skill,
    AgentComponentKind.Command,
    AgentComponentKind.Plugin,
    AgentComponentKind.Mcp,
    AgentComponentKind.Tool,
    AgentComponentKind.Workflow,
    AgentComponentKind.Hook,
    AgentComponentKind.Config,
  ])("hides the LOC/$ card for non-verifiable kind %s", (kind) => {
    expect(hasKlocCard(makeDetail({ kind, locPerDollar: null }))).toBe(false);
  });
});
