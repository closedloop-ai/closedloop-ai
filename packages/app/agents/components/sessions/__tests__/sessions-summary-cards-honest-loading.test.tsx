import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import {
  MATCHING_TOTAL_PENDING,
  MATCHING_TOTAL_UNAVAILABLE,
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import { SessionsSummaryCards } from "../sessions-summary-cards";

function usageFixture(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      totalSessions: 12,
      totalEstimatedCost: 42,
      apiEstimatedCost: 42,
      ...overrides,
    }
  );
}

function renderWithHonestLoading(
  usage: AgentSessionUsageSummary | undefined,
  isError = false,
  extraProps: Partial<ComponentProps<typeof SessionsSummaryCards>> = {}
) {
  const { matchingTotal = exactTotal(usage?.totalSessions), ...rest } =
    extraProps;
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <SessionsSummaryCards
        isError={isError}
        isLoading={false}
        matchingTotal={matchingTotal}
        usage={usage}
        {...rest}
      />
    </FeatureFlagAdapterProvider>
  );
}

function exactTotal(total: number | undefined): MatchingTotal {
  if (total === undefined) {
    return MATCHING_TOTAL_PENDING;
  }
  return { phase: MatchingTotalPhase.Exact, total };
}

// FEA-4128: the always-available cards — Sessions, Total tokens, Cost, and
// ISS-14615's Estimated session cost — that can skeleton their value slot
// while a source hydrates.
const ALWAYS_AVAILABLE_CARD_COUNT = 4;
const SESSIONS_CARD_COUNT = 6;

describe("ISS-5271 honest never-loaded state", () => {
  it("skeletons the always-available value slots and suppresses the fabricated '0' while usage has never loaded (flag ON)", () => {
    const { container } = renderWithHonestLoading(undefined);

    expect(screen.queryByText("0")).toBeNull();
    expect(screen.queryByText("$0")).toBeNull();
    expect(screen.queryByText("$0.00")).toBeNull();

    expect(screen.getByText("Sessions")).toBeInTheDocument();
    expect(screen.getByText("Total tokens")).toBeInTheDocument();
    // One skeleton per always-available card.
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      ALWAYS_AVAILABLE_CARD_COUNT
    );

    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("clears skeletons and renders real values once usage settles (flag ON, last-good values unaffected)", () => {
    const { container } = renderWithHonestLoading(usageFixture());

    expect(screen.getByText("12")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("states the matching total on the Sessions card, not usage.totalSessions (flag ON)", () => {
    renderWithHonestLoading(usageFixture({ totalSessions: 12 }), false, {
      matchingTotal: exactTotal(5),
    });

    const card = screen.getByText("Sessions").closest('[data-slot="card"]');
    if (!(card instanceof HTMLElement)) {
      throw new Error("No Sessions card found");
    }
    expect(within(card).getByText("5")).toBeInTheDocument();
    expect(within(card).queryByText("12")).toBeNull();
  });

  it("dashes the Sessions card when the matching total is unavailable even though usage settled (flag ON)", () => {
    renderWithHonestLoading(usageFixture({ totalSessions: 12 }), false, {
      matchingTotal: MATCHING_TOTAL_UNAVAILABLE,
    });

    const card = screen.getByText("Sessions").closest('[data-slot="card"]');
    if (!(card instanceof HTMLElement)) {
      throw new Error("No Sessions card found");
    }
    expect(within(card).getByText(KPI_NO_VALUE)).toBeInTheDocument();
    expect(within(card).queryByText("12")).toBeNull();
  });

  it("dashes all six cards on error without any skeleton — error outranks the never-loaded gate (flag ON)", () => {
    const { container } = renderWithHonestLoading(undefined, true, {
      matchingTotal: MATCHING_TOTAL_UNAVAILABLE,
    });

    // (a dash per card, no skeleton) is unchanged.
    expect(screen.getAllByText("—")).toHaveLength(SESSIONS_CARD_COUNT);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("keeps rendering a TRUE settled zero as '0' (flag ON) — an honest empty is a measurement, not an unknown", () => {
    const { container } = renderWithHonestLoading(
      usageFixture({ totalSessions: 0, totalInputTokens: 1000 })
    );

    expect(screen.getByText("0")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("skeletons rather than fabricating '0' when the local FALLBACK read errored while the cloud usage never loaded (flag ON)", () => {
    const { container } = renderWithHonestLoading(undefined, false, {
      isLocalError: true,
      transientRecovering: true,
    });

    expect(screen.queryByText("0")).toBeNull();
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      ALWAYS_AVAILABLE_CARD_COUNT
    );
  });

  it("skeletons the never-loaded cards when the local fallback errored and no transient recovery is in flight (flag ON)", () => {
    const { container } = renderWithHonestLoading(undefined, false, {
      isLocalError: true,
    });

    expect(screen.queryByText("0")).toBeNull();
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      ALWAYS_AVAILABLE_CARD_COUNT
    );
  });

  it("still dashes without spinning when the local fallback errored AND the cloud read failed (flag ON)", () => {
    const { container } = renderWithHonestLoading(undefined, true, {
      matchingTotal: MATCHING_TOTAL_UNAVAILABLE,
      isLocalError: true,
      transientRecovering: true,
    });

    expect(screen.getAllByText("—")).toHaveLength(SESSIONS_CARD_COUNT);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
  });
});
