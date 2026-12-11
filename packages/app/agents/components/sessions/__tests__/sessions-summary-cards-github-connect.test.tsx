import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PRS_SHIPPED_METRIC_CARD_LABEL } from "../sessions-summary-card-labels";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const CONNECT_GITHUB_RE = /connect (?:to )?github/i;
const SIGN_IN_RE = /sign in/i;

const SIGNED_IN_EMPTY_CAPTION = "merged in range";

function prsShippedCard(container: HTMLElement): HTMLElement {
  const card = [...container.querySelectorAll('[data-slot="card"]')].find(
    (node) => node.textContent?.includes(PRS_SHIPPED_METRIC_CARD_LABEL)
  );
  if (!card) {
    throw new Error("PRs Shipped card not found on the summary row");
  }
  return card as HTMLElement;
}

function usageFixture(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return {
    viewerScope: AgentSessionViewerScope.Organization,
    totalSessions: 12,
    earliestSessionAt: null,
    latestSessionAt: null,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 42,
    subscriptionEstimatedCost: 0,
    apiEstimatedCost: 42,
    mergedPrCount: null,
    mergedLocPerDollar: null,
    byUser: [],
    byModel: [],
    byHarness: [],
    byRepository: [],
    lastSyncTargets: [],
    ...overrides,
  };
}

function handlerTarget(onConnect: () => void): GitHubConnectTarget {
  return { action: GitHubConnectAction.Connect, onConnect };
}

function renderStrip({
  githubConnected,
  authenticated = true,
  usage = usageFixture(),
  githubConnect,
}: {
  githubConnected?: boolean;
  authenticated?: boolean;
  usage?: AgentSessionUsageSummary;
  githubConnect?: GitHubConnectTarget;
}) {
  return render(
    <SessionsSummaryCards
      authenticated={authenticated}
      githubConnect={githubConnect}
      githubConnected={githubConnected}
      isLoading={false}
      usage={usage}
    />
  );
}

describe("ISS-7869 Sessions connect ask — signed in, no GitHub connection", () => {
  // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
  it.skip("offers a live Connect GitHub action on a delivery card with nothing to state", () => {
    const onConnect = vi.fn();
    const { container } = renderStrip({
      githubConnected: false,
      githubConnect: handlerTarget(onConnect),
    });
    const card = within(prsShippedCard(container));

    expect(screen.getByText(PRS_SHIPPED_METRIC_CARD_LABEL)).toBeInTheDocument();
    const control = card.getByRole("button", { name: CONNECT_GITHUB_RE });
    expect(card.queryByRole("link", { name: CONNECT_GITHUB_RE })).toBeNull();

    fireEvent.click(control);
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
  it.skip("completes the ask with the shared supporting sentence, like the dashboard cards", () => {
    const { container } = renderStrip({
      githubConnected: false,
      githubConnect: handlerTarget(vi.fn()),
    });

    expect(
      within(prsShippedCard(container)).getByText(
        GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].cardSupportingCopy ??
          ""
      )
    ).toBeInTheDocument();
  });

  // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
  it.skip("does not ask when the connection status is UNKNOWN", () => {
    const { container } = renderStrip({
      githubConnected: undefined,
      githubConnect: handlerTarget(vi.fn()),
    });
    const card = within(prsShippedCard(container));

    expect(card.queryByRole("button", { name: CONNECT_GITHUB_RE })).toBeNull();
    expect(card.getByText(SIGNED_IN_EMPTY_CAPTION)).toBeInTheDocument();
  });

  it("states a real value rather than buying the ask by withdrawing it", () => {
    const { container } = renderStrip({
      githubConnected: false,
      githubConnect: handlerTarget(vi.fn()),
      usage: usageFixture({ mergedPrCount: 7 }),
    });
    const card = within(prsShippedCard(container));

    expect(card.getByText("7")).toBeInTheDocument();
    expect(card.queryByRole("button", { name: CONNECT_GITHUB_RE })).toBeNull();
  });
});

describe("ISS-7866 Sessions signed-out ask — one verb, on the card", () => {
  // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
  it.skip("renders the CONNECT ask INSIDE the card it unlocks, never a sign-in one", () => {
    const onConnect = vi.fn();
    const { container } = renderStrip({
      authenticated: false,
      githubConnected: false,
      githubConnect: handlerTarget(onConnect),
    });
    const card = prsShippedCard(container);

    const control = within(card).getByRole("button", {
      name: CONNECT_GITHUB_RE,
    });
    expect(card.contains(control)).toBe(true);
    expect(screen.queryByRole("button", { name: SIGN_IN_RE })).toBeNull();

    fireEvent.click(control);
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
  it.skip("asks even when the connection read never landed, because signed out is not unknown", () => {
    const { container } = renderStrip({
      authenticated: false,
      githubConnected: undefined,
      githubConnect: handlerTarget(vi.fn()),
    });
    const card = within(prsShippedCard(container));

    expect(
      card.getByRole("button", { name: CONNECT_GITHUB_RE })
    ).toBeInTheDocument();
    expect(card.getByText("No data")).toBeInTheDocument();
    expect(card.queryByText(SIGNED_IN_EMPTY_CAPTION)).toBeNull();
  });
});
