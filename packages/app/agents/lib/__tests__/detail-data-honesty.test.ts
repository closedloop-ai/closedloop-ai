import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { makeDetail } from "@repo/app/agents/components/workspace/agent-component-fixtures";
import { describe, expect, it } from "vitest";
import { type ComponentMetric, componentMetrics } from "../detail-data";

type DetailBranchRow = AgentComponentDetail["branchesTab"][number];
const unmeasuredBranch = {
  prState: null,
  additions: null,
  deletions: null,
  filesChanged: null,
  estimatedCostUsd: null,
} as DetailBranchRow;

const cardKeys = (metrics: readonly ComponentMetric[]): string[] =>
  metrics.map((metric) => metric.key);

const card = (
  metrics: readonly ComponentMetric[],
  key: string
): ComponentMetric | undefined => metrics.find((metric) => metric.key === key);

describe("componentMetrics — dead operand cards (ISS-5519)", () => {
  const subagentWithUnmeasuredBranches = makeDetail({
    kind: AgentComponentKind.Subagent,
    locPerDollar: 9.03,
    branchesTab: Array.from({ length: 12 }, () => unmeasuredBranch),
  });

  it("drops Lines shipped and Total cost when nothing measured them", () => {
    const metrics = componentMetrics(subagentWithUnmeasuredBranches);

    expect(cardKeys(metrics)).not.toContain("lines");
    expect(cardKeys(metrics)).not.toContain("cost");
  });

  it("keeps rendering the LOC/$ it can actually compute", () => {
    const metrics = componentMetrics(subagentWithUnmeasuredBranches);

    expect(card(metrics, "loc-per-dollar")?.value).toBe("9.03");
  });

  it("still renders both cards when the branch rows carry real measurements", () => {
    const measured = makeDetail({
      kind: AgentComponentKind.Subagent,
      branchesTab: [
        { ...unmeasuredBranch, additions: 120, estimatedCostUsd: 4 },
        { ...unmeasuredBranch, additions: 30, estimatedCostUsd: 1.5 },
      ],
    });

    const metrics = componentMetrics(measured);

    expect(card(metrics, "lines")?.value).toBe("150");
    expect(card(metrics, "cost")?.value).toBe("$5.50");
  });
});

describe("componentMetrics — Merged PRs population (ISS-5521)", () => {
  const cappedCohort = makeDetail({
    sessions: 7247,
    mergedPrs: 996,
    mergedPrsTruncated: true,
  });

  it("marks a capped count as a floor rather than a total", () => {
    const merged = card(componentMetrics(cappedCohort), "merged");

    expect(merged?.value).toBe("996+");
  });

  it("names the population it actually counted, and stops claiming every session", () => {
    const merged = card(componentMetrics(cappedCohort), "merged");

    expect(merged?.info?.what).not.toContain("every session");
    expect(merged?.info?.how).not.toContain("full session cohort");
    expect(merged?.info?.how).toContain("a single bounded read");
  });

  it("leaves an uncapped cohort's count and copy untouched", () => {
    const wholeCohort = makeDetail({
      sessions: 300,
      mergedPrs: 42,
      mergedPrsTruncated: false,
    });

    const merged = card(componentMetrics(wholeCohort), "merged");

    expect(merged?.value).toBe("42");
    expect(merged?.info?.what).toContain("every session");
  });

  it("does not caveat a count it does not have", () => {
    const merged = card(
      componentMetrics(
        makeDetail({ mergedPrs: null, mergedPrsTruncated: true })
      ),
      "merged"
    );

    expect(merged?.value).toBe("—");
  });

  it("does not claim the floor is strictly exceeded", () => {
    const merged = card(componentMetrics(cappedCohort), "merged");

    expect(merged?.info?.how).toContain("may be higher");
    expect(merged?.info?.how).not.toContain("The real number is higher");
  });
});

describe("componentMetrics — undeclared Merged PRs coverage (ISS-5521 skew)", () => {
  const skewedProducer = (): AgentComponentDetail => {
    const detail = makeDetail({ sessions: 7247, mergedPrs: 996 });
    Reflect.deleteProperty(detail, "mergedPrsTruncated");
    return detail;
  };

  it("stops claiming the count covered every session", () => {
    const merged = card(componentMetrics(skewedProducer()), "merged");

    expect(merged?.info?.what).not.toContain("every session");
    expect(merged?.info?.how).not.toContain("full session cohort");
    expect(merged?.info?.how).toContain("may be higher");
  });

  it("does not invent a cap the producer never reported", () => {
    const merged = card(componentMetrics(skewedProducer()), "merged");

    expect(merged?.value).toBe("996");
  });
});
