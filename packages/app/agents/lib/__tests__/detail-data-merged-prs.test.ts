import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { describe, expect, it } from "vitest";
import { componentMetrics } from "../detail-data";

function makeDetail(
  overrides: Partial<AgentComponentDetail>
): AgentComponentDetail {
  return {
    id: "id",
    slug: "tool::_create_pull_request",
    name: "_create_pull_request",
    kind: AgentComponentKind.Tool,
    invocations: 61,
    sessions: 55,
    locPerDollar: null,
    mergedPrs: null,
    branchesTab: [],
    ...overrides,
  } as AgentComponentDetail;
}

type DetailBranchRow = AgentComponentDetail["branchesTab"][number];
const unhydratedBranch = { prState: null, additions: null } as DetailBranchRow;

const mergedCardValue = (detail: AgentComponentDetail): string | undefined =>
  componentMetrics(detail).find((metric) => metric.key === "merged")?.value;

describe("componentMetrics Merged PRs (ISS-4798)", () => {
  it("renders the API's mergedPrs when the branch rows carry no PR state", () => {
    const detail = makeDetail({
      mergedPrs: 42,
      branchesTab: Array.from({ length: 88 }, () => unhydratedBranch),
    });

    expect(mergedCardValue(detail)).toBe("42");
  });

  it("does not recount from branchesTab when the two disagree", () => {
    const detail = makeDetail({
      mergedPrs: 42,
      branchesTab: [{ prState: "MERGED" } as DetailBranchRow],
    });

    expect(mergedCardValue(detail)).toBe("42");
  });

  it("shows an em-dash, not a fabricated 0, when mergedPrs is not computable", () => {
    const detail = makeDetail({
      mergedPrs: null,
      branchesTab: [unhydratedBranch],
    });

    expect(mergedCardValue(detail)).toBe("—");
  });

  it("still shows a real zero when the API measured zero merged PRs", () => {
    expect(mergedCardValue(makeDetail({ mergedPrs: 0 }))).toBe("0");
  });

  it("formats a large count with thousands separators", () => {
    expect(mergedCardValue(makeDetail({ mergedPrs: 1234 }))).toBe("1,234");
  });

  it("shows the dash, not NaN, when the payload omits mergedPrs entirely", () => {
    const skewed = makeDetail({});
    Reflect.deleteProperty(skewed, "mergedPrs");

    expect(mergedCardValue(skewed)).toBe("—");
  });
});

describe("componentMetrics unhydrated branch aggregates (ISS-4798)", () => {
  const subagent = (
    branchesTab: AgentComponentDetail["branchesTab"]
  ): AgentComponentDetail =>
    makeDetail({
      kind: AgentComponentKind.Subagent,
      mergedPrs: 42,
      branchesTab,
    });

  const cardValue = (
    detail: AgentComponentDetail,
    key: string
  ): string | undefined =>
    componentMetrics(detail).find((metric) => metric.key === key)?.value;

  it("still sums the rows that ARE hydrated", () => {
    const detail = subagent([
      { additions: 120, estimatedCostUsd: 1.5 } as DetailBranchRow,
      { additions: 30, estimatedCostUsd: 2.25 } as DetailBranchRow,
      unhydratedBranch,
    ]);

    expect(cardValue(detail, "lines")).toBe("150");
    expect(cardValue(detail, "cost")).toBe("$3.75");
  });

  it("still reports a genuinely measured zero", () => {
    const detail = subagent([
      { additions: 0, estimatedCostUsd: 0 } as DetailBranchRow,
    ]);

    expect(cardValue(detail, "lines")).toBe("0");
    expect(cardValue(detail, "cost")).toBe("$0.00");
  });

  it("labels the population the Merged PRs card counts", () => {
    const card = componentMetrics(subagent([unhydratedBranch])).find(
      (metric) => metric.key === "merged"
    );

    expect(card?.info?.what).toContain("session");
    expect(card?.info?.how).toContain("not the branch rows listed below");
  });
});
