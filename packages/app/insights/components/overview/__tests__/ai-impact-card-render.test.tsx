import type { DeliveryInsightsResponse } from "@repo/api/src/types/insights";
import {
  InsightsSection,
  InsightsTileAvailabilityState,
} from "@repo/api/src/types/insights";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AiImpactCard } from "../ai-impact-card";

const EMPTY_SERIES = { series: [], points: [] };
const TOP_REPO_LABEL = "Top repo by output";
const METRIC_PARAGRAPHS = 3;

function delivery(
  tileAvailability?: DeliveryInsightsResponse["tileAvailability"]
): DeliveryInsightsResponse {
  return {
    kpis: [],
    tileAvailability,
    charts: {
      prTrend: EMPTY_SERIES,
      prByRepo: [],
      meanTimeToMerge: [],
      prByState: [],
      branchLifespan: [],
      branchesWithoutPr: [],
    },
  };
}

function topRepoDetail(): string {
  const wrapper = screen.getByText(TOP_REPO_LABEL).parentElement;
  if (!wrapper) {
    throw new Error("Top repo metric label has no wrapper element");
  }
  const paragraphs = Array.from(wrapper.querySelectorAll("p"));
  if (paragraphs.length !== METRIC_PARAGRAPHS) {
    throw new Error(
      `Expected ${METRIC_PARAGRAPHS} paragraphs in the metric wrapper, found ${paragraphs.length}`
    );
  }
  return paragraphs.at(-1)?.textContent ?? "";
}

describe("AiImpactCard top-repo caption (ISS-8424)", () => {
  it("renders the not-measured caption when the producer reports prByRepo unavailable", () => {
    render(
      <AiImpactCard
        sections={{
          [InsightsSection.Delivery]: delivery({
            "chart:prByRepo": InsightsTileAvailabilityState.Unavailable,
          }),
        }}
      />
    );

    expect(topRepoDetail()).toBe("Not measured yet");
  });

  it("renders the genuine-zero caption when the producer reports it available", () => {
    render(
      <AiImpactCard
        sections={{
          [InsightsSection.Delivery]: delivery({
            "chart:prByRepo": InsightsTileAvailabilityState.Available,
          }),
        }}
      />
    );

    expect(topRepoDetail()).toBe("No merged PRs yet");
  });
});
