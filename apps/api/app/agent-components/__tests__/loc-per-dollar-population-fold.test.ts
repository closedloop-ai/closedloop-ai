import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { LOC_SOURCE_GIT } from "@repo/api/src/utils/session-loc";
import { describe, expect, it } from "vitest";
import {
  foldPopulationLocPerDollar,
  type SessionLocCost,
} from "../loc-per-dollar";

const SHARED_SESSION = "session-shared";
const ALPHA_SOLO_SESSION = "session-alpha-solo";
const BRAVO_SOLO_SESSION = "session-bravo-solo";

function locCost(loc: number, cost: number): SessionLocCost {
  return {
    branch: null,
    cost,
    costMeasured: true,
    loc,
    locSource: LOC_SOURCE_GIT,
    repositoryFullName: null,
    tokens: null,
  };
}

function unmeasuredCost(loc: number): SessionLocCost {
  return { ...locCost(loc, 0), costMeasured: false };
}

function corpus() {
  return {
    components: [
      { kind: AgentComponentKind.Subagent, slug: "alpha" },
      { kind: AgentComponentKind.Subagent, slug: "bravo" },
    ],
    locCostBySession: new Map<string, SessionLocCost>([
      [SHARED_SESSION, locCost(1000, 100)],
      [ALPHA_SOLO_SESSION, locCost(100, 100)],
      [BRAVO_SOLO_SESSION, locCost(200, 50)],
    ]),
    sessionIdsBySlug: new Map<string, Iterable<string>>([
      ["alpha", [SHARED_SESSION, ALPHA_SOLO_SESSION]],
      ["bravo", [SHARED_SESSION, BRAVO_SOLO_SESSION]],
    ]),
  };
}

describe("foldPopulationLocPerDollar", () => {
  it("counts a session shared by two components exactly once", () => {
    const { components, sessionIdsBySlug, locCostBySession } = corpus();

    const result = foldPopulationLocPerDollar(
      components,
      sessionIdsBySlug,
      locCostBySession
    );

    expect(result.locPerDollar).toBe(5.2);
    expect(result.locPerDollar).not.toBe(5.5);
    expect(result.locPerDollar).not.toBeCloseTo(6.5714, 3);
    expect(result.locPerDollar).not.toBe(6.75);
    expect(result.sampleSize).toBe(2);
  });

  it("excludes a non-verifiable kind from both the union and the count", () => {
    const { components, sessionIdsBySlug, locCostBySession } = corpus();
    const withTool = [
      ...components,
      { kind: AgentComponentKind.Tool, slug: "grep" },
    ];
    sessionIdsBySlug.set("grep", ["session-tool"]);
    locCostBySession.set("session-tool", locCost(9000, 1));

    const result = foldPopulationLocPerDollar(
      withTool,
      sessionIdsBySlug,
      locCostBySession
    );

    expect(result.locPerDollar).toBe(5.2);
    expect(result.sampleSize).toBe(2);
  });

  it("skips a non-finite or negative session rather than summing it", () => {
    const { components, sessionIdsBySlug, locCostBySession } = corpus();
    sessionIdsBySlug.set("alpha", [
      SHARED_SESSION,
      ALPHA_SOLO_SESSION,
      "session-nan",
      "session-negative",
    ]);
    locCostBySession.set("session-nan", locCost(50, Number.NaN));
    locCostBySession.set("session-negative", locCost(-5, -5));

    const result = foldPopulationLocPerDollar(
      components,
      sessionIdsBySlug,
      locCostBySession
    );

    expect(result.locPerDollar).toBe(5.2);
    expect(result.sampleSize).toBe(2);
  });

  it("folds a cost-only population to unavailable, not to a rate", () => {
    const result = foldPopulationLocPerDollar(
      [
        { kind: AgentComponentKind.Subagent, slug: "lines-only" },
        { kind: AgentComponentKind.Subagent, slug: "cost-only" },
      ],
      new Map<string, Iterable<string>>([
        ["lines-only", ["session-lines"]],
        ["cost-only", ["session-cost"]],
      ]),
      new Map<string, SessionLocCost>([
        ["session-lines", unmeasuredCost(400)],
        ["session-cost", locCost(0, 100)],
      ])
    );

    expect(result.locPerDollar).toBeNull();
    expect(result.sampleSize).toBe(0);
  });

  it("zeroes the sample when the union cannot be measured at all", () => {
    const result = foldPopulationLocPerDollar(
      [
        { kind: AgentComponentKind.Subagent, slug: "alpha" },
        { kind: AgentComponentKind.Subagent, slug: "bravo" },
      ],
      new Map<string, Iterable<string>>([
        ["alpha", ["session-a"]],
        ["bravo", ["session-b"]],
      ]),
      new Map<string, SessionLocCost>([
        ["session-a", unmeasuredCost(400)],
        ["session-b", unmeasuredCost(600)],
      ])
    );

    expect(result.locPerDollar).toBeNull();
    expect(result.sampleSize).toBe(0);
  });

  it("is not carried by a near-free component, as the mean of ratios was", () => {
    const components = [
      { kind: AgentComponentKind.Subagent, slug: "workhorse" },
      ...["t1", "t2", "t3", "t4"].map((slug) => ({
        kind: AgentComponentKind.Subagent,
        slug,
      })),
    ];
    const sessionIdsBySlug = new Map<string, Iterable<string>>([
      ["workhorse", ["s-workhorse"]],
      ...["t1", "t2", "t3", "t4"].map((slug): [string, Iterable<string>] => [
        slug,
        [`s-${slug}`],
      ]),
    ]);
    const locCostBySession = new Map<string, SessionLocCost>([
      ["s-workhorse", locCost(18_000, 600)],
      ...["t1", "t2", "t3", "t4"].map((slug): [string, SessionLocCost] => [
        `s-${slug}`,
        locCost(40, 0.03),
      ]),
    ]);

    const result = foldPopulationLocPerDollar(
      components,
      sessionIdsBySlug,
      locCostBySession
    );

    expect(result.locPerDollar).toBeCloseTo(30.26, 2);
    expect(result.locPerDollar).toBeLessThan(40);
    expect(result.sampleSize).toBe(5);
  });

  it("excludes a session whose cost was never measured", () => {
    const { components, sessionIdsBySlug, locCostBySession } = corpus();
    sessionIdsBySlug.set("bravo", [
      SHARED_SESSION,
      BRAVO_SOLO_SESSION,
      "session-unpriced",
    ]);
    locCostBySession.set("session-unpriced", unmeasuredCost(50));

    const result = foldPopulationLocPerDollar(
      components,
      sessionIdsBySlug,
      locCostBySession
    );

    expect(result.locPerDollar).toBe(5.2);
    expect(result.locPerDollar).not.toBe(5.4);
    expect(result.sampleSize).toBe(2);
  });

  it("includes a MEASURED zero cost — free work is a real figure", () => {
    const { components, sessionIdsBySlug, locCostBySession } = corpus();
    sessionIdsBySlug.set("bravo", [
      SHARED_SESSION,
      BRAVO_SOLO_SESSION,
      "session-free",
    ]);
    locCostBySession.set("session-free", locCost(50, 0));

    const result = foldPopulationLocPerDollar(
      components,
      sessionIdsBySlug,
      locCostBySession
    );

    expect(result.locPerDollar).toBe(5.4);
    expect(result.sampleSize).toBe(2);
  });

  it("reports no sample when the fold yields nothing", () => {
    const result = foldPopulationLocPerDollar(
      [{ kind: AgentComponentKind.Subagent, slug: "alpha" }],
      new Map<string, Iterable<string>>([["alpha", ["session-missing"]]]),
      new Map<string, SessionLocCost>()
    );

    expect(result.locPerDollar).toBeNull();
    expect(result.sampleSize).toBe(0);
  });
});
