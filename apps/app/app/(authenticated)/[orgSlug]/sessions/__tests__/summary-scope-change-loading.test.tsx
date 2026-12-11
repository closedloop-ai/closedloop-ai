import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS,
  SessionsSummaryCardId,
} from "@repo/app/agents/components/sessions/sessions-summary-card-visibility";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  resetSessionsPageTestState,
  useAgentSessionUsageMock,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

const PREVIOUS_SCOPE_TOKENS = 565;
const TOKENS_CARD_LABEL =
  ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS[
    SessionsSummaryCardId.Tokens
  ];
const LOADING_DETAIL = "Loading…";

function usageFixture(totalInputTokens: number): AgentSessionUsageSummary {
  return {
    apiEstimatedCost: 0,
    byHarness: [],
    byModel: [],
    byRepository: [],
    byUser: [],
    earliestSessionAt: null,
    lastSyncTargets: [],
    latestSessionAt: null,
    subscriptionEstimatedCost: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    totalInputTokens,
    totalOutputTokens: 0,
    totalSessions: 1,
    viewerScope: AgentSessionViewerScope.Organization,
  };
}

function settledRead() {
  return {
    data: usageFixture(PREVIOUS_SCOPE_TOKENS),
    isError: false,
    isFetching: false,
    isLoading: false,
    isLoadingError: false,
    isPending: false,
    isPlaceholderData: false,
  };
}

function previousScopeHeldRead() {
  return {
    ...settledRead(),
    isFetching: true,
    isPlaceholderData: true,
  };
}

function tokensCard(): HTMLElement {
  const card = screen
    .getAllByText(TOKENS_CARD_LABEL)[0]
    ?.closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) {
    throw new Error("No Total Tokens metric card found");
  }
  return card;
}

describe("sessions summary row across a cache-key change (ISS-9897)", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
    localStorage.clear();
  });

  it("paints the figures the read settled for this scope", () => {
    useAgentSessionUsageMock.mockReturnValue(settledRead());

    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    expect(
      within(tokensCard()).getByText(String(PREVIOUS_SCOPE_TOKENS))
    ).toBeVisible();
    expect(screen.queryByText(LOADING_DETAIL)).toBeNull();
  });

  it("skeletons rather than paint the previous key's figures", () => {
    useAgentSessionUsageMock.mockReturnValue(previousScopeHeldRead());

    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    expect(
      within(tokensCard()).queryByText(String(PREVIOUS_SCOPE_TOKENS))
    ).toBeNull();
    expect(within(tokensCard()).queryByText("0")).toBeNull();
    expect(screen.getAllByText(LOADING_DETAIL).length).toBeGreaterThan(0);
  });
});
