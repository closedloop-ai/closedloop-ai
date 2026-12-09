import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  TOTAL_ESTIMATED_COST_ALIAS_LABEL,
  TOTAL_ESTIMATED_COST_COPY,
} from "@repo/api/src/types/total-estimated-cost-copy";
import { describe, expect, it } from "vitest";
import {
  CostCardPresentationMode,
  hasReportableCostSplit,
  resolveCostCardDetail,
  resolveCostCardPresentation,
  resolveCostTileSlots,
} from "../cost-card-presentation";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";

function usageFixture(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      totalEstimatedCost: 150,
      subscriptionEstimatedCost: 50,
      apiEstimatedCost: 100,
      meteredEstimatedCost: 40,
      unknownEstimatedCost: 60,
      ...overrides,
    }
  );
}

describe("resolveCostCardPresentation", () => {
  it.each([
    { name: "NaN", apiEstimatedCost: Number.NaN },
    { name: "positive infinity", apiEstimatedCost: Number.POSITIVE_INFINITY },
    { name: "negative infinity", apiEstimatedCost: Number.NEGATIVE_INFINITY },
  ])(
    "drops the lanes but keeps the inclusive headline when its API total is $name",
    ({ apiEstimatedCost }) => {
      const presentation = resolveCostCardPresentation(
        usageFixture({ apiEstimatedCost })
      );

      expect(presentation).toEqual({
        mode: CostCardPresentationMode.Total,
        cost: 150,
        label: TOTAL_ESTIMATED_COST_ALIAS_LABEL,
        info: TOTAL_ESTIMATED_COST_COPY.info,
      });
    }
  );

  it("headlines the inclusive total under copy that promises it, even when the payload cannot split", () => {
    const presentation = resolveCostCardPresentation(
      usageFixture({
        totalEstimatedCost: 100,
        apiEstimatedCost: 30,
        subscriptionEstimatedCost: 70,
        meteredEstimatedCost: 30,
        unknownEstimatedCost: undefined,
      })
    );

    expect(presentation.mode).toBe(CostCardPresentationMode.Total);
    expect(presentation.cost).toBe(100);
    expect(presentation.cost).not.toBe(30);
    expect(presentation.label).toBe(TOTAL_ESTIMATED_COST_ALIAS_LABEL);
    expect(presentation.info.what).toContain("every billing type included");
  });

  it("uses the breakdown presentation with no flag of its own", () => {
    expect(resolveCostCardPresentation(usageFixture())).toEqual({
      mode: CostCardPresentationMode.Breakdown,
      cost: 150,
      label: TOTAL_ESTIMATED_COST_ALIAS_LABEL,
      info: TOTAL_ESTIMATED_COST_COPY.info,
    });
  });

  it("headlines the subscription-inclusive total, not a narrower lane", () => {
    const presentation = resolveCostCardPresentation(usageFixture());

    expect(presentation.mode).toBe(CostCardPresentationMode.Breakdown);
    expect(presentation.cost).toBe(150);
    expect(presentation.cost).not.toBe(100);
    expect(presentation.cost).not.toBe(40);
    expect(presentation.label).toBe(TOTAL_ESTIMATED_COST_ALIAS_LABEL);
  });

  it("drops the lanes when the split does not reconcile", () => {
    const presentation = resolveCostCardPresentation(
      usageFixture({ meteredEstimatedCost: 5, unknownEstimatedCost: 5 })
    );

    expect(presentation.mode).toBe(CostCardPresentationMode.Total);
    expect(presentation.cost).toBe(150);
    expect(presentation.label).toBe(TOTAL_ESTIMATED_COST_ALIAS_LABEL);
  });

  it("refuses breakdown when the three lanes do not reconcile with the total", () => {
    const presentation = resolveCostCardPresentation(
      usageFixture({ totalEstimatedCost: 900 })
    );

    expect(presentation.mode).toBe(CostCardPresentationMode.Total);
  });

  it("refuses breakdown when a lane is negative", () => {
    const presentation = resolveCostCardPresentation(
      usageFixture({
        subscriptionEstimatedCost: -50,
        totalEstimatedCost: 50,
      })
    );

    expect(presentation.mode).toBe(CostCardPresentationMode.Total);
  });

  it("refuses breakdown for a cohort that consumed tokens and priced nothing", () => {
    const presentation = resolveCostCardPresentation(
      usageFixture({
        totalInputTokens: 620_000_000,
        totalOutputTokens: 640_000_000,
        totalEstimatedCost: 0,
        subscriptionEstimatedCost: 0,
        apiEstimatedCost: 0,
        meteredEstimatedCost: 0,
        unknownEstimatedCost: 0,
      })
    );

    expect(presentation.mode).not.toBe(CostCardPresentationMode.Breakdown);
  });

  it("drops the lanes for a payload that cannot split", () => {
    expect(
      resolveCostCardPresentation(
        usageFixture({ unknownEstimatedCost: undefined })
      ).mode
    ).toBe(CostCardPresentationMode.Total);
  });
});

describe("hasReportableCostSplit", () => {
  it.each([
    {
      name: "missing metered half",
      overrides: { meteredEstimatedCost: undefined },
    },
    {
      name: "null unknown half from the wire",
      overrides: { unknownEstimatedCost: null as unknown as number },
    },
    {
      name: "non-finite metered half",
      overrides: { meteredEstimatedCost: Number.NaN },
    },
    {
      name: "negative unknown half",
      overrides: { unknownEstimatedCost: -1 },
    },
    {
      name: "unreconciled halves",
      overrides: { meteredEstimatedCost: 41 },
    },
  ])("rejects a $name", ({ overrides }) => {
    expect(hasReportableCostSplit(usageFixture(overrides))).toBe(false);
  });
});

describe("resolveCostCardDetail", () => {
  it("keeps the local provenance caption when no exclusion caption exists", () => {
    const detail = resolveCostCardDetail({
      loading: false,
      loadingDetail: "Loading…",
      localFallbackDetail: "From local history",
      errored: false,
      showingLocalFallback: true,
      unpriceable: false,
    });

    expect(detail).toBe("From local history");
  });
});

describe("resolveCostTileSlots in breakdown mode", () => {
  function slots(mode: CostCardPresentationMode, overrides = {}) {
    return resolveCostTileSlots({
      cardsLoading: false,
      costPresentation: {
        mode,
        cost: 150,
        label: TOTAL_ESTIMATED_COST_ALIAS_LABEL,
        info: { what: "" },
      },
      costUnknownActive: false,
      errored: false,
      loadingDetail: "Loading…",
      localFallbackDetail: "From local history",
      showingLocalFallback: false,
      usage: usageFixture(),
      ...overrides,
    });
  }

  it("states no subscription-share caption in breakdown mode", () => {
    expect(slots(CostCardPresentationMode.Breakdown).detail).toBeUndefined();
  });

  it("states no subscription-share caption in total mode either", () => {
    expect(slots(CostCardPresentationMode.Total).detail).toBeUndefined();
  });

  it("keeps the unpriceable reason caption in total mode", () => {
    expect(
      slots(CostCardPresentationMode.Total, {
        usage: usageFixture({
          totalInputTokens: 620_000_000,
          totalOutputTokens: 640_000_000,
          totalEstimatedCost: 0,
          subscriptionEstimatedCost: 0,
          apiEstimatedCost: 0,
          meteredEstimatedCost: 0,
          unknownEstimatedCost: 0,
        }),
      }).detail
    ).toBe("No cost recorded");
  });

  it("keeps the loading caption in breakdown mode", () => {
    expect(
      slots(CostCardPresentationMode.Breakdown, { cardsLoading: true }).detail
    ).toBe("Loading…");
  });

  it("keeps the local-fallback caption in breakdown mode", () => {
    expect(
      slots(CostCardPresentationMode.Breakdown, {
        showingLocalFallback: true,
      }).detail
    ).toBe("From local history");
  });
});

describe("resolveCostTileSlots settled-empty classification", () => {
  function slots(overrides = {}) {
    return resolveCostTileSlots({
      cardsLoading: false,
      costPresentation: {
        mode: CostCardPresentationMode.Total,
        cost: 150,
        label: TOTAL_ESTIMATED_COST_ALIAS_LABEL,
        info: { what: "" },
      },
      costUnknownActive: false,
      errored: false,
      loadingDetail: "Loading…",
      localFallbackDetail: "From local history",
      showingLocalFallback: false,
      usage: usageFixture(),
      ...overrides,
    });
  }

  it("does not call the reader's Unknown-cost facet a settled empty", () => {
    const result = slots({ costUnknownActive: true });

    expect(result.dashed).toBe(true);
    expect(result.settledEmpty).toBe(false);
  });

  it("does not call a malformed settled payload a settled empty", () => {
    const result = slots({
      costPresentation: {
        mode: CostCardPresentationMode.Total,
        cost: Number.NaN,
        label: TOTAL_ESTIMATED_COST_ALIAS_LABEL,
        info: { what: "" },
      },
      usage: usageFixture({ totalEstimatedCost: Number.NaN }),
    });

    expect(result.dashed).toBe(true);
    expect(result.settledEmpty).toBe(false);
  });

  it("does not call a failed read a settled empty", () => {
    const result = slots({ errored: true });

    expect(result.dashed).toBe(true);
    expect(result.settledEmpty).toBe(false);
  });

  it("classifies a genuinely unpriceable cohort", () => {
    const result = slots({
      usage: usageFixture({
        totalEstimatedCost: 0,
        apiEstimatedCost: 0,
        subscriptionEstimatedCost: 0,
        meteredEstimatedCost: 0,
        unknownEstimatedCost: 0,
        totalInputTokens: 5,
      }),
    });

    expect(result.dashed).toBe(true);
    expect(result.settledEmpty).toBe(true);
  });
});
