import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../shared/feature-flags/static-feature-flag-adapter";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import {
  PROJECT_ARTIFACT_METRICS,
  ProjectArtifactSummaryLoading,
} from "../project-artifact-summary";

// ISS-14493 IL-19 (team-lead ruling, 2026-11-26): Project Detail never draws a
// trend, so its loading cards render footerless, with no trend row.
describe("ProjectArtifactSummaryLoading cards (ISS-14493 IL-19)", () => {
  it("draws every loading card without a reserved trend row", () => {
    const { container } = render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY],
        })}
      >
        <ProjectArtifactSummaryLoading />
      </FeatureFlagAdapterProvider>
    );

    for (const metric of PROJECT_ARTIFACT_METRICS) {
      expect(screen.getByText(metric.label)).toBeInTheDocument();
    }
    const cards = container.querySelectorAll('[data-slot="card"]');
    expect(cards).toHaveLength(PROJECT_ARTIFACT_METRICS.length);
    for (const card of cards) {
      expect(
        card.querySelector('[data-slot="card-title"] [data-slot="skeleton"]')
      ).not.toBeNull();
      expect(card.querySelector('[data-slot="card-content"]')).toBeNull();
      expect(card.querySelector('[data-slot="card-header"]')).toHaveClass(
        "pb-0"
      );
    }
    expect(screen.queryByTestId("metric-card-trend-placeholder")).toBeNull();
  });
});
