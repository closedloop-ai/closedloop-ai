import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { describe, expect, it } from "vitest";
import { componentMetrics } from "../detail-data";

const METRIC_DASH = "—";

function makeDetail(
  overrides: Partial<AgentComponentDetail>
): AgentComponentDetail {
  return {
    id: "id",
    slug: "skill::create-feat",
    name: "create-feat",
    kind: AgentComponentKind.Skill,
    invocations: 0,
    sessions: 0,
    locPerDollar: null,
    mergedPrs: null,
    branchesTab: [],
    ...overrides,
  } as AgentComponentDetail;
}

const cardValue = (
  detail: AgentComponentDetail,
  key: string
): string | undefined =>
  componentMetrics(detail).find((metric) => metric.key === key)?.value;

describe("componentMetrics Invocations/Sessions (ISS-5363)", () => {
  it("renders the counts the API computed", () => {
    const detail = makeDetail({ invocations: 12, sessions: 2 });

    expect(cardValue(detail, "invocations")).toBe("12");
    expect(cardValue(detail, "sessions")).toBe("2");
    expect(cardValue(detail, "avg")).toBe("6");
  });

  it("shows the em-dash, not a confident 0, when the counts were not computed", () => {
    const detail = makeDetail({ invocations: null, sessions: null });

    expect(cardValue(detail, "invocations")).toBe(METRIC_DASH);
    expect(cardValue(detail, "sessions")).toBe(METRIC_DASH);
    expect(cardValue(detail, "avg")).toBe(METRIC_DASH);
    expect(cardValue(detail, "merged")).toBe(METRIC_DASH);
  });

  it("still renders a genuine zero as 0", () => {
    const detail = makeDetail({ invocations: 0, sessions: 0 });

    expect(cardValue(detail, "invocations")).toBe("0");
    expect(cardValue(detail, "sessions")).toBe("0");
    expect(cardValue(detail, "avg")).toBe(METRIC_DASH);
  });

  it("dashes a count a version-skewed producer omitted entirely", () => {
    const detail = makeDetail({});
    const skewed = { ...detail } as Record<string, unknown>;
    skewed.invocations = undefined;
    skewed.sessions = undefined;

    const metrics = componentMetrics(skewed as unknown as AgentComponentDetail);

    expect(metrics.find((m) => m.key === "invocations")?.value).toBe(
      METRIC_DASH
    );
    expect(metrics.find((m) => m.key === "sessions")?.value).toBe(METRIC_DASH);
  });
});
