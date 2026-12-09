import {
  AgentComponentKind,
  isLocPerDollarVerifiableKind,
} from "@repo/api/src/types/agent-component";
import type { AgentComponentVersionUsage } from "@repo/api/src/types/agent-component-version-usage";
import { EMPTY_COHORT_DELIVERY_METRICS } from "@repo/api/src/types/analytics";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { TOTAL_TOKENS_LABEL } from "@repo/api/src/types/total-tokens-copy";
import { EMPTY_VERSION_SPEND } from "@repo/api/src/utils/version-spend";
import { SESSION_LEVEL_ATTRIBUTION_CAVEAT } from "@repo/app/agents/lib/session-level-attribution-copy";
import {
  sessionLevelAttributionCaveat,
  versionUsageMetrics,
} from "@repo/app/agents/lib/version-usage-view";
import { describe, expect, it } from "vitest";

const TOKENS_KEY = "total-tokens";
const COST_KEY = "estimated-cost";

function entry(
  overrides: Partial<AgentComponentVersionUsage> = {}
): AgentComponentVersionUsage {
  return {
    hash: "aaaaaaaa1111",
    invocations: 6,
    sessions: 2,
    locPerDollar: null,
    truncated: false,
    ...EMPTY_COHORT_DELIVERY_METRICS,
    ...EMPTY_VERSION_SPEND,
    ...overrides,
  };
}

function row(kind: AgentComponentKind, key: string, over = {}) {
  return versionUsageMetrics(kind, entry(over)).find((r) => r.key === key);
}

describe("versionUsageMetrics — per-version spend rows (ISS-10467)", () => {
  it("names both figures with the canonical metric phrases", () => {
    expect(row(AgentComponentKind.Skill, TOKENS_KEY)?.label).toBe(
      TOTAL_TOKENS_LABEL
    );
    expect(row(AgentComponentKind.Skill, COST_KEY)?.label).toBe(
      TOTAL_ESTIMATED_COST_LABEL
    );
  });

  it("renders the spend rows for EVERY kind, unlike the LOC / $ ratio", () => {
    for (const kind of [
      AgentComponentKind.Skill,
      AgentComponentKind.Command,
      AgentComponentKind.Subagent,
    ]) {
      const keys = versionUsageMetrics(kind, entry()).map((r) => r.key);
      expect(keys).toContain(TOKENS_KEY);
      expect(keys).toContain(COST_KEY);
      expect(keys.includes("loc-per-dollar")).toBe(
        isLocPerDollarVerifiableKind(kind)
      );
    }
  });

  it("dashes an unmeasured figure and marks it unmeasured for the muted slot", () => {
    const tokens = row(AgentComponentKind.Skill, TOKENS_KEY);
    const cost = row(AgentComponentKind.Skill, COST_KEY);

    expect(tokens?.value).toBe("—");
    expect(cost?.value).toBe("—");
    expect(tokens?.measured).toBe(false);
    expect(cost?.measured).toBe(false);
  });

  it("formats a measured figure, including a measured zero", () => {
    expect(
      row(AgentComponentKind.Skill, TOKENS_KEY, { totalTokens: 1_250_000 })
        ?.value
    ).toBe("1.25M");
    expect(
      row(AgentComponentKind.Skill, COST_KEY, { estimatedCostUsd: 41.5 })?.value
    ).toBe("$41.50");
    const zero = row(AgentComponentKind.Skill, COST_KEY, {
      estimatedCostUsd: 0,
    });
    expect(zero?.value).toBe("$0.00");
    expect(zero?.measured).toBe(true);
  });

  it("marks a partially covered figure with the page's own floor glyph", () => {
    expect(
      row(AgentComponentKind.Skill, TOKENS_KEY, {
        totalTokens: 900,
        totalTokensPartial: true,
      })?.value
    ).toBe("900+");
    expect(
      row(AgentComponentKind.Skill, COST_KEY, {
        estimatedCostUsd: 12,
        estimatedCostPartial: true,
      })?.value
    ).toBe("$12.00+");
  });

  it("never decorates a no-value dash with the floor glyph", () => {
    expect(
      row(AgentComponentKind.Skill, COST_KEY, {
        estimatedCostUsd: null,
        estimatedCostPartial: true,
      })?.value
    ).toBe("—");
  });
});

describe("sessionLevelAttributionCaveat (ISS-10467)", () => {
  it("states the session-level admission for a kind that owes one", () => {
    expect(
      sessionLevelAttributionCaveat(
        AgentComponentKind.Skill,
        entry({ estimatedCostUsd: 9 })
      )
    ).toBe(SESSION_LEVEL_ATTRIBUTION_CAVEAT);
    expect(
      sessionLevelAttributionCaveat(
        AgentComponentKind.Command,
        entry({ totalTokens: 10 })
      )
    ).toBe(SESSION_LEVEL_ATTRIBUTION_CAVEAT);
  });

  it("is silent for a kind whose attribution is reliable", () => {
    expect(
      sessionLevelAttributionCaveat(
        AgentComponentKind.Subagent,
        entry({ estimatedCostUsd: 9, totalTokens: 10 })
      )
    ).toBeNull();
  });

  it("is silent when neither figure was measured", () => {
    expect(
      sessionLevelAttributionCaveat(AgentComponentKind.Skill, entry())
    ).toBeNull();
    expect(
      sessionLevelAttributionCaveat(AgentComponentKind.Skill, undefined)
    ).toBeNull();
  });
});
