import type {
  AgentsInsightsResponse,
  CategoryBucket,
  DeliveryInsightsResponse,
  KpiStat,
} from "@repo/api/src/types/insights";
import {
  InsightsSection,
  InsightsTileAvailabilityState,
  KpiFormat,
} from "@repo/api/src/types/insights";
import { describe, expect, it } from "vitest";
import { AiImpactVolumeVocabulary, deriveAiImpact } from "../ai-impact-card";

const EMPTY_SERIES = { series: [], points: [] };

function kpi(key: string, value: number, format: KpiFormat): KpiStat {
  return { key, label: key, value, format, sub: "", deltaPct: null };
}

function delivery(
  kpis: KpiStat[],
  prByRepo: CategoryBucket[]
): DeliveryInsightsResponse {
  return {
    kpis,
    charts: {
      prTrend: EMPTY_SERIES,
      prByRepo,
      meanTimeToMerge: [],
      prByState: [],
      branchLifespan: [],
      branchesWithoutPr: [],
    },
  };
}

function agents(
  kpis: KpiStat[],
  modelBreakdown: CategoryBucket[]
): AgentsInsightsResponse {
  return {
    kpis,
    charts: { modelUsageOverTime: EMPTY_SERIES, modelBreakdown },
  };
}

function byKey(metrics: ReturnType<typeof deriveAiImpact>) {
  return Object.fromEntries(metrics.map((metric) => [metric.key, metric]));
}

describe("deriveAiImpact", () => {
  it("correlates the dashboard's separate KPIs and charts into a value story", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("cost", 400, KpiFormat.Currency),
            kpi("mergedCount", 8, KpiFormat.Number),
            kpi("mergedKloc", 4, KpiFormat.Number),
          ],
          [
            { key: "repo-a", label: "repo-a", value: 6 },
            { key: "repo-b", label: "repo-b", value: 2 },
          ]
        ),
        [InsightsSection.Agents]: agents(
          [kpi("tokens", 2000, KpiFormat.Tokens)],
          [
            { key: "sonnet", label: "Claude Sonnet", value: 30 },
            { key: "opus", label: "Claude Opus", value: 70 },
          ]
        ),
      })
    );

    expect(metrics["cost-per-pr"].value).toBe("$50");
    expect(metrics["tokens-per-kloc"].value).toBe("500");
    expect(metrics["top-model"].value).toBe("Claude Opus");
    expect(metrics["top-model"].detail).toBe("70% of cost");
    expect(metrics["top-repo"].value).toBe("repo-a");
    expect(metrics["top-repo"].detail).toBe("6 merged PRs");
  });

  it("falls back to an em dash instead of dividing by zero or inventing a leader", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("cost", 100, KpiFormat.Currency),
            kpi("mergedCount", 0, KpiFormat.Number),
            kpi("mergedKloc", 0, KpiFormat.Number),
          ],
          []
        ),
        [InsightsSection.Agents]: agents(
          [kpi("tokens", 100, KpiFormat.Tokens)],
          []
        ),
      })
    );

    expect(metrics["cost-per-pr"].value).toBe("—");
    expect(metrics["tokens-per-kloc"].value).toBe("—");
    expect(metrics["top-model"].value).toBe("—");
    expect(metrics["top-repo"].value).toBe("—");
  });

  it("suppresses the merged-PR cards when captured-PR KPIs render but nothing merged (FEA-2941/FEA-2947)", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("cost", 100, KpiFormat.Currency),
            kpi("merged", 10, KpiFormat.Number),
            kpi("kloc", 1.8, KpiFormat.Number),
            kpi("mergedCount", 0, KpiFormat.Number),
            kpi("mergedKloc", 0, KpiFormat.Number),
          ],
          []
        ),
        [InsightsSection.Agents]: agents(
          [kpi("tokens", 6_000_000, KpiFormat.Tokens)],
          [{ key: "opus", label: "Claude Opus", value: 100 }]
        ),
      })
    );

    expect(metrics["cost-per-pr"].value).toBe("—");
    expect(metrics["tokens-per-kloc"].value).toBe("—");
    expect(metrics["top-repo"].value).toBe("—");
    expect(metrics["top-repo"].detail).toBe("No merged PRs yet");
    expect(metrics["top-model"].value).toBe("Claude Opus");
  });

  it("suppresses cost/tokens claims when the ambiguous `merged`/`kloc` KPIs are present but `mergedCount`/`mergedKloc` are absent (FEA-2941/FEA-2946/FEA-2947)", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("cost", 600, KpiFormat.Currency),
            kpi("merged", 10, KpiFormat.Number),
            kpi("kloc", 5, KpiFormat.Number),
          ],
          [
            { key: "repo-a", label: "repo-a", value: 2 },
            { key: "repo-b", label: "repo-b", value: 1 },
          ]
        ),
        [InsightsSection.Agents]: agents(
          [kpi("tokens", 3000, KpiFormat.Tokens)],
          [{ key: "opus", label: "Claude Opus", value: 100 }]
        ),
      })
    );

    expect(metrics["cost-per-pr"].value).toBe("—");
    expect(metrics["tokens-per-kloc"].value).toBe("—");
    expect(metrics["top-repo"].value).toBe("repo-a");
    expect(metrics["top-repo"].detail).toBe("2 merged PRs");
  });

  it("renders all four metrics even when no sections have loaded", () => {
    expect(deriveAiImpact({})).toHaveLength(4);
  });

  it("rounds cost-per-merged-PR to a whole dollar (no cents, no compact k)", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("cost", 9060.84, KpiFormat.Currency),
            kpi("mergedCount", 1, KpiFormat.Number),
          ],
          []
        ),
        [InsightsSection.Agents]: agents([], []),
      })
    );

    expect(metrics["cost-per-pr"].value).toBe("$9,061");
  });

  it("divides cost by the merged-PR count, ignoring a larger captured `merged` KPI", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("cost", 100, KpiFormat.Currency),
            kpi("merged", 10, KpiFormat.Number),
            kpi("mergedCount", 1, KpiFormat.Number),
            kpi("kloc", 0, KpiFormat.Number),
          ],
          []
        ),
        [InsightsSection.Agents]: agents([], []),
      })
    );

    expect(metrics["cost-per-pr"].value).toBe("$100");
  });

  it("reports the same cost-per-merged-PR across the desktop and cloud surfaces", () => {
    const desktop = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("cost", 200, KpiFormat.Currency),
            kpi("merged", 10, KpiFormat.Number),
            kpi("mergedCount", 2, KpiFormat.Number),
          ],
          []
        ),
        [InsightsSection.Agents]: agents([], []),
      })
    );
    const cloud = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("cost", 200, KpiFormat.Currency),
            kpi("merged", 2, KpiFormat.Number),
            kpi("mergedCount", 2, KpiFormat.Number),
          ],
          []
        ),
        [InsightsSection.Agents]: agents([], []),
      })
    );

    expect(desktop["cost-per-pr"].value).toBe("$100");
    expect(cloud["cost-per-pr"].value).toBe(desktop["cost-per-pr"].value);
  });

  it("renders the honest empty state when `mergedCount` is absent (no ambiguous `merged` fallback)", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("cost", 300, KpiFormat.Currency),
            kpi("merged", 3, KpiFormat.Number),
          ],
          []
        ),
        [InsightsSection.Agents]: agents([], []),
      })
    );

    expect(metrics["cost-per-pr"].value).toBe("—");
  });

  it("divides tokens by the merged-lines KLOC, ignoring a larger captured `kloc` KPI", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("kloc", 10, KpiFormat.Number),
            kpi("mergedKloc", 2, KpiFormat.Number),
          ],
          []
        ),
        [InsightsSection.Agents]: agents(
          [kpi("tokens", 1000, KpiFormat.Tokens)],
          []
        ),
      })
    );

    expect(metrics["tokens-per-kloc"].value).toBe("500");
  });

  it("reports the same tokens-per-KLOC across the desktop and cloud surfaces", () => {
    const desktop = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("kloc", 10, KpiFormat.Number),
            kpi("mergedKloc", 2, KpiFormat.Number),
          ],
          []
        ),
        [InsightsSection.Agents]: agents(
          [kpi("tokens", 4000, KpiFormat.Tokens)],
          []
        ),
      })
    );
    const cloud = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [
            kpi("kloc", 2, KpiFormat.Number),
            kpi("mergedKloc", 2, KpiFormat.Number),
          ],
          []
        ),
        [InsightsSection.Agents]: agents(
          [kpi("tokens", 4000, KpiFormat.Tokens)],
          []
        ),
      })
    );

    expect(desktop["tokens-per-kloc"].value).toBe("2k");
    expect(cloud["tokens-per-kloc"].value).toBe(
      desktop["tokens-per-kloc"].value
    );
  });

  it("renders the honest empty state when `mergedKloc` is absent (no ambiguous `kloc` fallback)", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: delivery(
          [kpi("kloc", 5, KpiFormat.Number)],
          []
        ),
        [InsightsSection.Agents]: agents(
          [kpi("tokens", 2500, KpiFormat.Tokens)],
          []
        ),
      })
    );

    expect(metrics["tokens-per-kloc"].value).toBe("—");
  });

  it("degrades to the empty state when a resolved section has neither `kpis` nor `charts`", () => {
    const partialDelivery = {} as unknown as DeliveryInsightsResponse;
    const partialAgents = {} as unknown as AgentsInsightsResponse;

    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: partialDelivery,
        [InsightsSection.Agents]: partialAgents,
      })
    );

    expect(metrics["cost-per-pr"].value).toBe("—");
    expect(metrics["tokens-per-kloc"].value).toBe("—");
    expect(metrics["top-model"].value).toBe("—");
    expect(metrics["top-repo"].value).toBe("—");
  });
});

describe("top repo under an unmeasured merged-PR population", () => {
  function deliveryWithAvailability(
    tileAvailability: DeliveryInsightsResponse["tileAvailability"]
  ): DeliveryInsightsResponse {
    return { ...delivery([], []), tileAvailability };
  }

  it("says not-measured when the producer reports prByRepo unavailable", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: deliveryWithAvailability({
          "chart:prByRepo": InsightsTileAvailabilityState.Unavailable,
        }),
      })
    );

    expect(metrics["top-repo"].detail).toBe("Not measured yet");
  });

  it("still says no-merged-PRs when the tile is available and simply empty", () => {
    const metrics = byKey(
      deriveAiImpact({
        [InsightsSection.Delivery]: deliveryWithAvailability({
          "chart:prByRepo": InsightsTileAvailabilityState.Available,
        }),
      })
    );

    expect(metrics["top-repo"].detail).toBe("No merged PRs yet");
  });

  it("still says no-merged-PRs when the payload carries no availability map", () => {
    const metrics = byKey(
      deriveAiImpact({ [InsightsSection.Delivery]: delivery([], []) })
    );

    expect(metrics["top-repo"].detail).toBe("No merged PRs yet");
  });
});

describe("deriveAiImpact LOC terminology vocabulary", () => {
  it("renders the raw-line label and caption, over the raw-line operand", () => {
    const metrics = byKey(
      deriveAiImpact(
        {
          [InsightsSection.Delivery]: delivery(
            [
              kpi("mergedKloc", 4, KpiFormat.Number),
              kpi("mergedLoc", 4000, KpiFormat.Number),
            ],
            []
          ),
          [InsightsSection.Agents]: agents(
            [kpi("tokens", 2_000_000, KpiFormat.Tokens)],
            []
          ),
        },
        AiImpactVolumeVocabulary.Loc
      )
    );

    expect(metrics["tokens-per-kloc"]?.label).toBe("Tokens per LOC");
    expect(metrics["tokens-per-kloc"]?.detail).toBe("Tokens ÷ merged LOC");
    expect(metrics["tokens-per-kloc"]?.value).toBe("500");
  });

  it("reports a sub-1 ratio to two decimals rather than rounding it to 0", () => {
    const metrics = byKey(
      deriveAiImpact(
        {
          [InsightsSection.Delivery]: delivery(
            [kpi("mergedLoc", 4000, KpiFormat.Number)],
            []
          ),
          [InsightsSection.Agents]: agents(
            [kpi("tokens", 1600, KpiFormat.Tokens)],
            []
          ),
        },
        AiImpactVolumeVocabulary.Loc
      )
    );

    expect(metrics["tokens-per-kloc"]?.value).toBe("0.40");
  });

  it("keeps the KLOC shape on the deprecated key when the flag is off", () => {
    const metrics = byKey(
      deriveAiImpact(
        {
          [InsightsSection.Delivery]: delivery(
            [
              kpi("mergedKloc", 4, KpiFormat.Number),
              kpi("mergedLoc", 4000, KpiFormat.Number),
            ],
            []
          ),
          [InsightsSection.Agents]: agents(
            [kpi("tokens", 2_000_000, KpiFormat.Tokens)],
            []
          ),
        },
        AiImpactVolumeVocabulary.Kloc
      )
    );

    expect(metrics["tokens-per-kloc"]?.label).toBe("Tokens per KLOC");
    expect(metrics["tokens-per-kloc"]?.value).toBe("500k");
  });

  it("defaults to the KLOC shape, so an ungated caller is unchanged", () => {
    const sections = {
      [InsightsSection.Delivery]: delivery(
        [kpi("mergedKloc", 4, KpiFormat.Number)],
        []
      ),
      [InsightsSection.Agents]: agents(
        [kpi("tokens", 2000, KpiFormat.Tokens)],
        []
      ),
    };

    expect(byKey(deriveAiImpact(sections))["tokens-per-kloc"]?.label).toBe(
      "Tokens per KLOC"
    );
  });

  it("dashes rather than scaling when an old producer sends only mergedKloc", () => {
    const metrics = byKey(
      deriveAiImpact(
        {
          [InsightsSection.Delivery]: delivery(
            [kpi("mergedKloc", 4, KpiFormat.Number)],
            []
          ),
          [InsightsSection.Agents]: agents(
            [kpi("tokens", 2000, KpiFormat.Tokens)],
            []
          ),
        },
        AiImpactVolumeVocabulary.Loc
      )
    );

    expect(metrics["tokens-per-kloc"]?.label).toBe("Tokens per LOC");
    expect(metrics["tokens-per-kloc"]?.value).toBe("—");
  });

  it("dashes rather than scaling when only mergedLoc is present under the KLOC shape", () => {
    const metrics = byKey(
      deriveAiImpact(
        {
          [InsightsSection.Delivery]: delivery(
            [kpi("mergedLoc", 4000, KpiFormat.Number)],
            []
          ),
          [InsightsSection.Agents]: agents(
            [kpi("tokens", 2000, KpiFormat.Tokens)],
            []
          ),
        },
        AiImpactVolumeVocabulary.Kloc
      )
    );

    expect(metrics["tokens-per-kloc"]?.value).toBe("—");
  });
});
