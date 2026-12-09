import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
} from "@repo/api/src/types/insights";
import { InsightsSection } from "@repo/api/src/types/insights";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AiImpactVolumeVocabulary } from "../ai-impact-card";
import { AiImpactSlot } from "../ai-impact-slot";

const EMPTY_SERIES = { series: [], points: [] };
const NO_VALUE = "—";

const DELIVERY: DeliveryInsightsResponse = {
  kpis: [
    { key: "cost", label: "Estimated cost", value: 1200, format: "currency" },
    { key: "mergedCount", label: "PRs shipped", value: 4, format: "number" },
    { key: "mergedLoc", label: "Merged volume", value: 2000, format: "number" },
  ] as DeliveryInsightsResponse["kpis"],
  charts: {
    prTrend: EMPTY_SERIES,
    prByRepo: [{ key: "closedloop-ai", label: "closedloop-ai", value: 9 }],
    meanTimeToMerge: [],
    prByState: [],
    branchLifespan: [],
    branchesWithoutPr: [],
  },
};

const AGENTS = {
  kpis: [{ key: "tokens", label: "Tokens", value: 5000, format: "number" }],
  charts: {
    modelUsageOverTime: EMPTY_SERIES,
    modelBreakdown: [{ key: "claude-opus", label: "claude-opus", value: 30 }],
  },
} as unknown as AgentsInsightsResponse;

const ALL_READ = {
  [InsightsSection.Delivery]: false,
  [InsightsSection.Utilization]: false,
  [InsightsSection.Agents]: false,
} as const;

function renderSlot(overrides: {
  sections?: Record<string, unknown>;
  sectionLoading?: Record<InsightsSection, boolean>;
  sectionFailed?: Record<InsightsSection, boolean>;
}) {
  return render(
    <AiImpactSlot
      sectionFailed={overrides.sectionFailed ?? ALL_READ}
      sectionLoading={overrides.sectionLoading ?? ALL_READ}
      sectionStale={ALL_READ}
      sections={
        overrides.sections ?? {
          [InsightsSection.Delivery]: DELIVERY,
          [InsightsSection.Agents]: AGENTS,
        }
      }
    />
  );
}

function metric(label: string): { value: string; detail: string } {
  const wrapper = screen.getByText(label).parentElement;
  if (!wrapper) {
    throw new Error(`Metric ${label} has no wrapper element`);
  }
  const paragraphs = Array.from(wrapper.querySelectorAll("p"));
  return {
    value: paragraphs[1]?.textContent ?? "",
    detail: paragraphs.at(-1)?.textContent ?? "",
  };
}

describe("AiImpactSlot under a failed section", () => {
  it("still renders the two metrics an Agents failure takes no operand from", () => {
    renderSlot({
      sections: { [InsightsSection.Delivery]: DELIVERY },
      sectionFailed: { ...ALL_READ, [InsightsSection.Agents]: true },
    });

    expect(metric("Cost per merged PR").value).toBe("$300");
    expect(metric("Top repo by output").value).toBe("closedloop-ai");
    expect(metric("Top repo by output").detail).toBe("9 merged PRs");
  });

  it("renders no value for the metric whose numerator the failure took", () => {
    renderSlot({
      sections: { [InsightsSection.Delivery]: DELIVERY },
      sectionFailed: { ...ALL_READ, [InsightsSection.Agents]: true },
    });

    const tokens = metric(AiImpactVolumeVocabulary.Loc.label);
    expect(tokens.value).toBe(NO_VALUE);
    expect(tokens.detail).toBe(AiImpactVolumeVocabulary.Loc.detail);
  });

  it("does not report a measured zero for the model tile the failure emptied", () => {
    renderSlot({
      sections: { [InsightsSection.Delivery]: DELIVERY },
      sectionFailed: { ...ALL_READ, [InsightsSection.Agents]: true },
    });

    const topModel = metric("Top model by cost");
    expect(topModel.value).toBe(NO_VALUE);
    expect(topModel.detail).toBe("Not measured yet");
  });

  it("keeps the measured-zero caption when Agents answers and simply has none", () => {
    renderSlot({
      sections: {
        [InsightsSection.Delivery]: DELIVERY,
        [InsightsSection.Agents]: { ...AGENTS, charts: { modelBreakdown: [] } },
      },
    });

    expect(metric("Top model by cost").detail).toBe("No model cost yet");
  });

  it("does not report a measured zero for the repo tile a DELIVERY failure emptied", () => {
    renderSlot({
      sections: { [InsightsSection.Agents]: AGENTS },
      sectionFailed: { ...ALL_READ, [InsightsSection.Delivery]: true },
    });

    expect(metric("Top repo by output").detail).toBe("Not measured yet");
    expect(metric("Top model by cost").value).toBe("claude-opus");
  });
});

describe("AiImpactSlot while a section is in flight", () => {
  it("draws a placeholder rather than withholding the slot", () => {
    const { container } = renderSlot({
      sections: { [InsightsSection.Delivery]: DELIVERY },
      sectionLoading: { ...ALL_READ, [InsightsSection.Agents]: true },
    });

    expect(
      container.querySelector('[data-slot="skeleton"]')
    ).toBeInTheDocument();
    expect(
      screen.getByText("AI Impact").closest('[aria-hidden="true"]')
    ).not.toBeNull();
  });

  it("draws the card, not the placeholder, once both sections have answered", () => {
    const { container } = renderSlot({});

    expect(screen.getByText("AI Impact")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
  });
});
