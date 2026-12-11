import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { MERGED_LOC_PER_DOLLAR_LABEL as LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DASHBOARD_METRIC_CARD_CLASS_NAME } from "../../../../insights/components/overview/dashboard-card";
import { TOTAL_TOKENS_METRIC_CARD_LABEL } from "../sessions-summary-card-labels";
import {
  SESSIONS_DELIVERY_SUMMARY_CARD_IDS,
  SESSIONS_SUMMARY_CARD_IDS,
  SessionsSummaryCardId,
} from "../sessions-summary-card-visibility";
import { SessionsSummaryCards } from "../sessions-summary-cards";
import { SessionsSummaryCardsLoading } from "../sessions-summary-cards-loading";

const CARD_SELECTOR = '[data-slot="card"]';
const ALL_CARDS = SESSIONS_SUMMARY_CARD_IDS.length;
const DELIVERY_CARDS = SESSIONS_DELIVERY_SUMMARY_CARD_IDS.length;
const CONNECT_CTA_LABEL =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].cardCtaLabel ??
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].ctaLabel;
const CONNECT_EXPLANATION =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].gatedMetricExplanation;
const SIGN_IN_ACTION = "Sign in";
const CONNECT_TARGET: GitHubConnectTarget = {
  action: GitHubConnectAction.Connect,
  onConnect: () => undefined,
};

function usageFixture(): AgentSessionUsageSummary {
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
  };
}

describe("FEA-4217 — summary-card visibility", () => {
  it("paints all five cards when nothing is hidden", () => {
    const { container } = render(
      <SessionsSummaryCards isLoading={false} usage={usageFixture()} />
    );

    expect(container.querySelectorAll(CARD_SELECTOR)).toHaveLength(ALL_CARDS);
  });

  it("drops exactly the hidden cards from the settled strip and keeps the rest", () => {
    const { container } = render(
      <SessionsSummaryCards
        hiddenCardIds={
          new Set([
            SessionsSummaryCardId.Cost,
            SessionsSummaryCardId.LocPerDollar,
          ])
        }
        isLoading={false}
        usage={usageFixture()}
      />
    );

    expect(container.querySelectorAll(CARD_SELECTOR)).toHaveLength(
      ALL_CARDS - 2
    );
    expect(screen.queryByText(TOTAL_ESTIMATED_COST_LABEL)).toBeNull();
    expect(screen.queryByText(LOC_PER_DOLLAR_LABEL)).toBeNull();
    expect(screen.getByText("Sessions")).toBeInTheDocument();
    expect(
      screen.getByText(TOTAL_TOKENS_METRIC_CARD_LABEL)
    ).toBeInTheDocument();
    expect(screen.getByText("PRs Shipped")).toBeInTheDocument();
  });

  it("hides the SAME cards in the loading shell, so the strip does not change width when it settles", () => {
    const hiddenCardIds = new Set([SessionsSummaryCardId.Tokens]);
    const shell = render(
      <SessionsSummaryCardsLoading
        cardClassName=""
        hiddenCardIds={hiddenCardIds}
        loadingDetail="Loading…"
        locPerDollarLabel={LOC_PER_DOLLAR_LABEL}
        reservesDeltaSlot={false}
      />
    );

    expect(shell.container.querySelectorAll(CARD_SELECTOR)).toHaveLength(
      ALL_CARDS - 1
    );
    expect(screen.queryByText(TOTAL_TOKENS_METRIC_CARD_LABEL)).toBeNull();
    expect(screen.getByText("Sessions")).toBeInTheDocument();

    shell.unmount();
    const settled = render(
      <SessionsSummaryCards
        hiddenCardIds={hiddenCardIds}
        isLoading={false}
        usage={usageFixture()}
      />
    );
    expect(settled.container.querySelectorAll(CARD_SELECTOR)).toHaveLength(
      ALL_CARDS - 1
    );
  });

  it("renders NOTHING when every card is hidden, not an empty row", () => {
    const { container } = render(
      <SessionsSummaryCards
        hiddenCardIds={new Set(SESSIONS_SUMMARY_CARD_IDS)}
        isLoading={false}
        usage={usageFixture()}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("keeps a PARTIAL strip on the non-stretching card width", () => {
    const full = render(
      <SessionsSummaryCards
        isLoading={false}
        usage={usageFixture()}
        wrapBelow
      />
    );
    const fullCard = full.container.querySelector(CARD_SELECTOR);
    expect(fullCard?.className).toContain("w-full");
    expect(fullCard?.className).not.toContain("md:w-[var(--summary-card-min)]");

    full.unmount();
    const partial = render(
      <SessionsSummaryCards
        hiddenCardIds={new Set([SessionsSummaryCardId.Cost])}
        isLoading={false}
        usage={usageFixture()}
        wrapBelow
      />
    );
    const partialCard = partial.container.querySelector(CARD_SELECTOR);
    expect(partialCard?.className).toContain("md:w-[var(--summary-card-min)]");
  });

  it("keeps a PARTIAL strip on that width for a host that supplies its own card class", () => {
    const { container } = render(
      <SessionsSummaryCards
        cardClassName={DASHBOARD_METRIC_CARD_CLASS_NAME}
        hiddenCardIds={new Set([SessionsSummaryCardId.Cost])}
        isLoading={false}
        usage={usageFixture()}
        wrapBelow
      />
    );

    const partialCard = container.querySelector(CARD_SELECTOR);
    expect(partialCard?.className).toContain("--summary-card-min");
    expect(partialCard?.className).toContain("h-full");
  });

  it("paints every card for a stored view that predates a card, rather than dropping the unknown one", () => {
    const { container } = render(
      <SessionsSummaryCards
        hiddenCardIds={new Set(["a-card-that-never-existed"])}
        isLoading={false}
        usage={usageFixture()}
      />
    );

    expect(container.querySelectorAll(CARD_SELECTOR)).toHaveLength(ALL_CARDS);
  });

  it("drops the gated ask once BOTH delivery cards are hidden", () => {
    const { container } = render(
      <SessionsSummaryCards
        authenticated={false}
        githubConnect={CONNECT_TARGET}
        hiddenCardIds={
          new Set([
            SessionsSummaryCardId.PrsShipped,
            SessionsSummaryCardId.LocPerDollar,
          ])
        }
        isLoading={false}
        usage={usageFixture()}
      />
    );

    expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
    expect(
      screen.queryByRole("button", { name: CONNECT_CTA_LABEL })
    ).toBeNull();
    expect(container.querySelectorAll(CARD_SELECTOR)).toHaveLength(
      ALL_CARDS - DELIVERY_CARDS
    );
  });

  it("keeps the gated ask on the ONE delivery card still visible", () => {
    render(
      <SessionsSummaryCards
        authenticated={false}
        githubConnect={CONNECT_TARGET}
        hiddenCardIds={new Set([SessionsSummaryCardId.PrsShipped])}
        isLoading={false}
        usage={usageFixture()}
      />
    );

    expect(
      screen.getAllByRole("button", { name: CONNECT_CTA_LABEL })
    ).toHaveLength(1);
    expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
    expect(screen.queryByRole("button", { name: SIGN_IN_ACTION })).toBeNull();
  });
});
