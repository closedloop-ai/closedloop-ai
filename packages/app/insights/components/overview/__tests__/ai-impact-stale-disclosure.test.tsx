import type { InsightsSection } from "@repo/api/src/types/insights";
import {
  InsightsSection as InsightsSectionValues,
  KpiFormat,
} from "@repo/api/src/types/insights";
import type { InsightsSectionData } from "@repo/app/insights/components/tile-content";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AiImpactCard, isAiImpactStale } from "../ai-impact-card";
import {
  MIXED_SELECTION_DESCRIPTION,
  ROW_UPDATING_DESCRIPTION,
  ROW_UPDATING_LABEL,
} from "../dashboard-refreshing";

const ALL_CURRENT: Record<InsightsSection, boolean> = {
  [InsightsSectionValues.Delivery]: false,
  [InsightsSectionValues.Utilization]: false,
  [InsightsSectionValues.Agents]: false,
};

const SECTIONS: InsightsSectionData = {
  [InsightsSectionValues.Delivery]: {
    kpis: [
      {
        key: "cost",
        label: "Cost",
        value: 400,
        format: KpiFormat.Currency,
        deltaPct: null,
        sub: "",
      },
      {
        key: "mergedCount",
        label: "PRs shipped",
        value: 8,
        format: KpiFormat.Number,
        deltaPct: null,
        sub: "",
      },
    ],
    charts: {
      branchesWithoutPr: [],
      branchLifespan: [],
      meanTimeToMerge: [],
      prByRepo: [],
      prByState: [],
      prTrend: { series: [], points: [] },
    },
  },
  [InsightsSectionValues.Agents]: {
    kpis: [
      {
        key: "tokens",
        label: "Tokens",
        value: 1000,
        format: KpiFormat.Tokens,
        deltaPct: null,
        sub: "",
      },
    ],
    charts: {
      modelBreakdown: [],
      modelUsageOverTime: { series: [], points: [] },
    },
  },
};

describe("isAiImpactStale", () => {
  it("is false while both of the card's sections answer for the selected key", () => {
    expect(isAiImpactStale(ALL_CURRENT)).toBe(false);
  });

  it("is true when EITHER section is still serving the previous key", () => {
    expect(
      isAiImpactStale({
        ...ALL_CURRENT,
        [InsightsSectionValues.Delivery]: true,
      })
    ).toBe(true);
    expect(
      isAiImpactStale({ ...ALL_CURRENT, [InsightsSectionValues.Agents]: true })
    ).toBe(true);
  });

  it("ignores a section the card does not read", () => {
    expect(
      isAiImpactStale({
        ...ALL_CURRENT,
        [InsightsSectionValues.Utilization]: true,
      })
    ).toBe(false);
  });
});

describe("AiImpactCard stale disclosure", () => {
  it("renders no disclosure while the card's sections are current", () => {
    render(<AiImpactCard sections={SECTIONS} />);

    expect(screen.queryByText(ROW_UPDATING_LABEL)).not.toBeInTheDocument();
    expect(screen.getByText("AI Impact")).toBeInTheDocument();
  });

  it("discloses the previous-key payload, inside the card that relocates on expand", async () => {
    render(<AiImpactCard sections={SECTIONS} stale />);

    const chip = await screen.findByTitle(MIXED_SELECTION_DESCRIPTION);
    expect(chip).toBeInTheDocument();
    const card = chip.closest('[data-slot="card"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("AI Impact");
  });

  it("names the MIX rather than claiming the whole card is the previous range", async () => {
    render(<AiImpactCard sections={SECTIONS} stale />);

    expect(
      await screen.findByText(MIXED_SELECTION_DESCRIPTION)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(ROW_UPDATING_DESCRIPTION)
    ).not.toBeInTheDocument();
  });

  it("keeps every derived metric drawn beneath the disclosure", async () => {
    render(<AiImpactCard sections={SECTIONS} stale />);
    await screen.findByText(ROW_UPDATING_LABEL);

    expect(screen.getByText("Cost per merged PR")).toBeInTheDocument();
    expect(screen.getByText("Tokens per LOC")).toBeInTheDocument();
  });
});
