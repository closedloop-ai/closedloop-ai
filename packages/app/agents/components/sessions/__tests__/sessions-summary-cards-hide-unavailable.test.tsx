import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { MERGED_LOC_PER_DOLLAR_LABEL as LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  PRS_SHIPPED_METRIC_CARD_LABEL,
  SESSIONS_METRIC_CARD_LABEL,
} from "../sessions-summary-card-labels";
import { SessionsSummaryCardId } from "../sessions-summary-card-visibility";
import { SessionsSummaryCards } from "../sessions-summary-cards";

describe("Sessions summary cards under metric-card-hide-unavailable", () => {
  it("retires the delivery card whose count never arrived", () => {
    renderStrip({ usage: usageFixture({ mergedPrCount: null }) });

    expect(
      screen.queryByText(PRS_SHIPPED_METRIC_CARD_LABEL)
    ).not.toBeInTheDocument();
    expect(screen.getByText(SESSIONS_METRIC_CARD_LABEL)).toBeInTheDocument();
    expect(screen.getByText(LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
  });

  it("keeps a real zero, which is a fact about the population", () => {
    renderStrip({ usage: usageFixture({ mergedPrCount: 0 }) });

    expect(screen.getByText(PRS_SHIPPED_METRIC_CARD_LABEL)).toBeInTheDocument();
  });

  it("keeps a non-finite merged-PR count visible", () => {
    renderStrip({
      usage: usageFixture({ mergedPrCount: Number.NaN }),
    });

    expect(screen.getByText(PRS_SHIPPED_METRIC_CARD_LABEL)).toBeInTheDocument();
  });

  it("retires a non-finite LOC/$ ratio when another visible card survives", () => {
    renderStrip({
      usage: usageFixture({
        mergedLocPerDollar: Number.POSITIVE_INFINITY,
      }),
    });

    expect(screen.queryByText(LOC_PER_DOLLAR_LABEL)).not.toBeInTheDocument();
    expect(screen.getByText(PRS_SHIPPED_METRIC_CARD_LABEL)).toBeInTheDocument();
  });

  it("never takes the last visible card, whatever the reader already hid", () => {
    renderStrip({
      hidden: new Set([
        SessionsSummaryCardId.Sessions,
        SessionsSummaryCardId.Tokens,
        SessionsSummaryCardId.Cost,
      ]),
      usage: usageFixture({ mergedLocPerDollar: null, mergedPrCount: null }),
    });

    expect(screen.getByText(PRS_SHIPPED_METRIC_CARD_LABEL)).toBeInTheDocument();
    expect(screen.getByText(LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
  });

  it("still thins a partly-hidden row that keeps a survivor", () => {
    renderStrip({
      hidden: new Set([
        SessionsSummaryCardId.Sessions,
        SessionsSummaryCardId.Tokens,
      ]),
      usage: usageFixture({ mergedPrCount: null }),
    });

    expect(
      screen.queryByText(PRS_SHIPPED_METRIC_CARD_LABEL)
    ).not.toBeInTheDocument();
    expect(screen.getByText(LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
  });
});

function usageFixture(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return {
    viewerScope: AgentSessionViewerScope.Organization,
    totalSessions: 12,
    earliestSessionAt: null,
    latestSessionAt: null,
    totalInputTokens: 1000,
    totalOutputTokens: 200,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 42,
    subscriptionEstimatedCost: 0,
    apiEstimatedCost: 42,
    mergedPrCount: 7,
    mergedLocPerDollar: 3.5,
    byUser: [],
    byModel: [],
    byHarness: [],
    byRepository: [],
    lastSyncTargets: [],
    ...overrides,
  };
}

function renderStrip({
  hidden,
  usage,
}: {
  hidden?: ReadonlySet<string>;
  usage: AgentSessionUsageSummary;
}) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <SessionsSummaryCards
        githubConnected
        hiddenCardIds={hidden}
        isLoading={false}
        usage={usage}
      />
    </FeatureFlagAdapterProvider>
  );
}
