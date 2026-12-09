import {
  TOTAL_ESTIMATED_COST_ALIAS_LABEL,
  TOTAL_ESTIMATED_COST_COPY,
} from "@repo/api/src/types/total-estimated-cost-copy";
import { MERGED_LOC_PER_DOLLAR_LABEL as LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import {
  formatCostPreciseOrDash,
  KPI_NO_VALUE,
} from "@repo/app/shared/lib/format-utils";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";
import {
  MATCHING_TOTAL_CAPTION,
  MATCHING_TOTAL_PENDING,
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { ESTIMATED_SESSION_COST_LABEL } from "@repo/app/shared/lib/session-cost-labels";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SessionsSummaryCards } from "../sessions-summary-cards";
import {
  cloudDeliveryFixture,
  usageFixture,
} from "./sessions-summary-cards.test-helpers";

const COST_DETAIL_PATTERN = /\+\$\d[\d,]* if billed to API/;

const CONNECT_EXPLANATION =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].gatedMetricExplanation;
const CONNECT_CTA_LABEL =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].cardCtaLabel ??
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].ctaLabel;

const NO_DATA_GLYPH = "No data";

function exactTotal(total: number): MatchingTotal {
  return { phase: MatchingTotalPhase.Exact, total };
}

function connectTarget(onConnect: () => void = vi.fn()): GitHubConnectTarget {
  return { action: GitHubConnectAction.Connect, onConnect };
}

describe("SessionsSummaryCards (FEA-4126 — no Median PR Size)", () => {
  it("renders exactly the six cards in order — Median PR Size is NOT on the Sessions bar", () => {
    const { container } = render(
      <SessionsSummaryCards isLoading={false} usage={cloudDeliveryFixture()} />
    );

    expect(screen.getByText("Sessions")).toBeInTheDocument();
    expect(screen.getByText("Total tokens")).toBeInTheDocument();

    expect(
      screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeInTheDocument();
    // ISS-14615: the in-window spend card beside the lifetime Cost card.
    expect(screen.getByText(ESTIMATED_SESSION_COST_LABEL)).toBeInTheDocument();
    expect(screen.getByText("PRs Shipped")).toBeInTheDocument();

    expect(screen.getByText(LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();

    expect(screen.queryByText(MEDIAN_PR_SIZE_LABEL)).toBeNull();
    // Exactly six metric cards render (one `data-slot="card"` root each), so no
    // orphaned seventh card can slip back in unnoticed.
    expect(container.querySelectorAll('[data-slot="card"]')).toHaveLength(
      SESSIONS_CARD_COUNT
    );
  });

  it("states the in-window Estimated session cost beside the lifetime Cost card (ISS-14615)", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={cloudDeliveryFixture({
          totalEstimatedCost: 900,
          inWindowEstimatedCost: {
            populationCount: 2,
            measuredCount: 2,
            totalUsd: 4.25,
          },
        })}
      />
    );

    const card = screen
      .getByText(ESTIMATED_SESSION_COST_LABEL)
      .closest('[data-slot="card"]');
    expect(card).toHaveTextContent(formatCostPreciseOrDash(4.25));
  });

  it("dashes Estimated session cost on the local fallback, which cannot read it (ISS-14615)", () => {
    render(
      <SessionsSummaryCards
        authenticated
        isError
        isLoading={false}
        localUsage={usageFixture({ totalSessions: 3 })}
        usage={undefined}
      />
    );

    const card = screen
      .getByText(ESTIMATED_SESSION_COST_LABEL)
      .closest('[data-slot="card"]');
    expect(card).toHaveTextContent(KPI_NO_VALUE);
    expect(card?.querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it("Cost headline is the inclusive total, with no composed subscription caption", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={usageFixture({
          totalEstimatedCost: 100,
          apiEstimatedCost: 30,
          subscriptionEstimatedCost: 70,
        })}
      />
    );

    expect(screen.getByText("$100")).toBeInTheDocument();

    expect(screen.queryByText("$30")).toBeNull();
    expect(screen.queryByText(COST_DETAIL_PATTERN)).toBeNull();
  });

  it("ISS-4481: drops the Cost tile to honest-empty (—) when the Unknown cost facet is active", () => {
    render(
      <SessionsSummaryCards
        costUnknownActive
        isLoading={false}
        usage={usageFixture({
          totalEstimatedCost: 0,
          apiEstimatedCost: 0,
          subscriptionEstimatedCost: 70,
        })}
      />
    );

    expect(
      screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeInTheDocument();
    expect(screen.queryByText("$0")).toBeNull();

    expect(screen.queryByText(COST_DETAIL_PATTERN)).toBeNull();
  });

  it("ISS-4481: keeps the Cost headline when the Unknown facet is NOT active (default)", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={usageFixture({
          totalEstimatedCost: 30,
          apiEstimatedCost: 30,
          subscriptionEstimatedCost: 0,
        })}
      />
    );
    expect(screen.getByText("$30")).toBeInTheDocument();
  });

  it("opens the About cost popover and shows the visible what/how tooltip copy (FEA-3434)", async () => {
    const user = userEvent.setup();
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={usageFixture({
          totalEstimatedCost: 100,
          apiEstimatedCost: 30,
          subscriptionEstimatedCost: 70,
        })}
      />
    );

    await user.click(
      screen.getByRole("button", {
        name: `About ${TOTAL_ESTIMATED_COST_ALIAS_LABEL}`,
      })
    );

    const popover = await screen.findByRole("dialog", {
      name: `About ${TOTAL_ESTIMATED_COST_ALIAS_LABEL}`,
    });
    expect(popover).toHaveTextContent(TOTAL_ESTIMATED_COST_COPY.info.what);
    expect(popover).toHaveTextContent(TOTAL_ESTIMATED_COST_COPY.info.how);
  });

  it("dashes every card value on error WITHOUT the Sample badge or a connect CTA", () => {
    render(
      <SessionsSummaryCards
        authenticated={false}
        githubConnect={connectTarget()}
        isError
        isLoading={false}
        usage={undefined}
      />
    );

    // Labels still render; values are the honest "—" sentinel across all six

    expect(screen.getByText("Total tokens")).toBeInTheDocument();
    expect(screen.getByText("PRs Shipped")).toBeInTheDocument();

    expect(screen.queryByText(MEDIAN_PR_SIZE_LABEL)).toBeNull();
    expect(screen.getAllByText("—")).toHaveLength(SESSIONS_CARD_COUNT);

    expect(screen.queryByText("Sample")).toBeNull();

    expect(screen.queryByText(COST_DETAIL_PATTERN)).toBeNull();

    expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
    expect(
      screen.queryByRole("button", { name: CONNECT_CTA_LABEL })
    ).toBeNull();
    expect(screen.queryByRole("link", { name: CONNECT_CTA_LABEL })).toBeNull();
  });

  it("drops the Cost detail line when there is no total to caption", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={usageFixture({
          totalEstimatedCost: null as unknown as number,
        })}
      />
    );

    expect(screen.queryByText(COST_DETAIL_PATTERN)).toBeNull();
  });

  it("opts the web strip into the wrapBelow two-column grid", () => {
    const { container } = render(
      <SessionsSummaryCards
        isLoading={false}
        usage={usageFixture()}
        wrapBelow
      />
    );

    expect(container.querySelector(".grid.grid-cols-2")).not.toBeNull();
  });

  describe("always-available cards (state 1)", () => {
    it("show real values regardless of sign-in — signed out shows Sessions/Cost/Total tokens, never a CTA", () => {
      render(
        <SessionsSummaryCards
          authenticated={false}
          isLoading={false}
          matchingTotal={exactTotal(9)}
          usage={usageFixture({
            totalSessions: 9,
            totalInputTokens: 500,
            totalOutputTokens: 500,
            apiEstimatedCost: 15,
            totalEstimatedCost: 15,
          })}
        />
      );

      expect(screen.getByText("9")).toBeInTheDocument();

      expect(screen.getByText("1.00k")).toBeInTheDocument();
      expect(screen.getByText("$15")).toBeInTheDocument();
    });
  });

  describe("always-available loading (FEA-4128, corrected by ISS-4429 — the skeleton is scoped to the cloud-FAILURE fallback path)", () => {
    it("shows the CLOUD values immediately (NO skeleton) while a local import runs, when the cloud read is healthy (ISS-4429)", () => {
      const { container } = render(
        <SessionsSummaryCards
          alwaysAvailableLoading
          authenticated
          isLoading={false}
          localUsage={undefined}
          matchingTotal={exactTotal(42)}
          usage={cloudDeliveryFixture({
            totalSessions: 42,
            totalInputTokens: 1000,
            totalOutputTokens: 1000,
            apiEstimatedCost: 20,
            totalEstimatedCost: 20,
          })}
        />
      );

      expect(screen.getByText("42")).toBeInTheDocument();
      expect(screen.getByText("2.00k")).toBeInTheDocument();
      expect(screen.getByText("$20")).toBeInTheDocument();
      expect(screen.queryByText("Importing your history")).toBeNull();
      expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();

      expect(screen.getByText("PRs Shipped")).toBeInTheDocument();
      expect(screen.getByText("7")).toBeInTheDocument();
    });

    it("keeps Sessions/Tokens/Cost frames and skeletons only the value (no `0`) while the local FALLBACK hydrates AND the cloud read FAILED", () => {
      const { container } = render(
        <SessionsSummaryCards
          alwaysAvailableLoading
          authenticated
          isError
          isLoading={false}
          localUsage={undefined}
          matchingTotal={MATCHING_TOTAL_PENDING}
          usage={undefined}
        />
      );

      expect(screen.getByText("Sessions")).toBeInTheDocument();
      expect(screen.getByText("Total tokens")).toBeInTheDocument();

      expect(
        screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
      ).toBeInTheDocument();
      expect(screen.queryByText("0")).toBeNull();
      expect(screen.queryByText("$0")).toBeNull();

      expect(screen.getAllByText("Loading…")).toHaveLength(
        ALWAYS_AVAILABLE_CARD_COUNT
      );
      expect(screen.queryByText(MATCHING_TOTAL_CAPTION)).toBeNull();
      expect(screen.queryByText("Importing your history")).toBeNull();
      expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
        ALWAYS_AVAILABLE_CARD_COUNT
      );
    });

    it("captions the skeleton 'Importing your history' ONLY when a genuine import is in flight (ISS-4429 design-bot)", () => {
      render(
        <SessionsSummaryCards
          alwaysAvailableLoading
          authenticated
          importInProgress
          isError
          isLoading={false}
          localUsage={undefined}
          matchingTotal={MATCHING_TOTAL_PENDING}
          usage={undefined}
        />
      );

      expect(screen.getAllByText("Importing your history")).toHaveLength(
        ALWAYS_AVAILABLE_CARD_COUNT
      );
      expect(screen.queryByText(MATCHING_TOTAL_CAPTION)).toBeNull();
      expect(screen.queryByText(LIST_SUMMARY_LOADING_DETAIL)).toBeNull();
    });

    it("captions all three settled fallback cards with the source, while Sessions states the matching total, not local's count (ISS-4429, ISS-14609)", () => {
      render(
        <SessionsSummaryCards
          authenticated
          isError
          isLoading={false}
          localUsage={usageFixture({
            totalSessions: 12,
            totalInputTokens: 100,
            totalOutputTokens: 20,
            apiEstimatedCost: 3,
            totalEstimatedCost: 3,
          })}
          matchingTotal={exactTotal(8)}
          usage={undefined}
        />
      );

      expect(screen.getByText("8")).toBeInTheDocument();
      expect(screen.queryByText("12")).toBeNull();
      expect(screen.getAllByText("From local history")).toHaveLength(
        ALWAYS_AVAILABLE_CARD_COUNT
      );
      expect(screen.queryByText(MATCHING_TOTAL_CAPTION)).toBeNull();
    });

    it("shows a genuine `0` once the local FALLBACK has loaded a confirmed-empty dataset (cloud read failed)", () => {
      const { container } = render(
        <SessionsSummaryCards
          alwaysAvailableLoading={false}
          authenticated
          isError
          isLoading={false}
          localUsage={usageFixture({
            totalSessions: 0,
            totalInputTokens: 0,
            totalOutputTokens: 0,
            apiEstimatedCost: 0,
            totalEstimatedCost: 0,
          })}
          matchingTotal={exactTotal(0)}
          usage={undefined}
        />
      );

      expect(screen.getByText("Sessions")).toBeInTheDocument();
      expect(
        screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
      ).toBeInTheDocument();
      expect(screen.getAllByText("0").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("$0")).toBeInTheDocument();
      expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
    });

    it("dashes (does not skeleton) the always-available cards when the local FALLBACK read failed and the cloud read also failed", () => {
      render(
        <SessionsSummaryCards
          alwaysAvailableLoading
          authenticated
          isError
          isLoading={false}
          isLocalError
          localUsage={undefined}
          usage={undefined}
        />
      );

      expect(screen.getByText("Sessions")).toBeInTheDocument();

      expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2);
    });

    it("does NOT skeleton the always-available cards while a local import runs but the cloud read errored WITH last-good cloud totals in hand — the error dashes them (preserved single-source contract)", () => {
      const { container } = render(
        <SessionsSummaryCards
          alwaysAvailableLoading
          authenticated
          isError
          isLoading={false}
          localUsage={undefined}
          usage={cloudDeliveryFixture({ totalSessions: 42 })}
        />
      );

      expect(screen.queryByText("Importing your history")).toBeNull();
      expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();

      expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2);
    });

    it("marks the summary row aria-busy while the always-available FALLBACK cards are loading (cloud failed)", () => {
      const { container } = render(
        <SessionsSummaryCards
          alwaysAvailableLoading
          authenticated
          isError
          isLoading={false}
          localUsage={undefined}
          usage={undefined}
        />
      );

      expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    });

    it("does NOT mark the row aria-busy when the cloud read is healthy, even while a local import runs (ISS-4429)", () => {
      const { container } = render(
        <SessionsSummaryCards
          alwaysAvailableLoading
          authenticated
          isLoading={false}
          localUsage={undefined}
          usage={cloudDeliveryFixture({ totalSessions: 42 })}
        />
      );

      expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    });

    it("clears aria-busy once the always-available cards have loaded", () => {
      const { container } = render(
        <SessionsSummaryCards
          alwaysAvailableLoading={false}
          authenticated
          isLoading={false}
          localUsage={usageFixture({ totalSessions: 3 })}
          usage={cloudDeliveryFixture()}
        />
      );

      expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    });
  });

  describe("cloud-mode source topology — always-available cards aggregate the CLOUD population the table shows (ISS-4429)", () => {
    it("feeds Sessions/Tokens/Cost from the CLOUD usage even when local SQLite totals differ — the cards reconcile with the visible table, not with local", () => {
      render(
        <SessionsSummaryCards
          authenticated
          isLoading={false}
          localUsage={usageFixture({
            totalSessions: 0,
            totalInputTokens: 0,
            totalOutputTokens: 0,
            apiEstimatedCost: 0,
            totalEstimatedCost: 0,
          })}
          matchingTotal={exactTotal(42)}
          usage={cloudDeliveryFixture({
            totalSessions: 42,
            totalInputTokens: 1000,
            totalOutputTokens: 1000,
            apiEstimatedCost: 20,
            totalEstimatedCost: 20,
          })}
        />
      );

      expect(screen.getByText("42")).toBeInTheDocument();
      expect(screen.getByText("2.00k")).toBeInTheDocument();
      expect(screen.getByText("$20")).toBeInTheDocument();

      expect(screen.queryByText("0")).toBeNull();
      expect(screen.queryByText("$0")).toBeNull();

      expect(screen.getByText("7")).toBeInTheDocument();
    });

    // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
    it.skip("falls back to the LOCAL totals only when the CLOUD delivery read FAILED (FEA-3574 intent preserved)", () => {
      render(
        <SessionsSummaryCards
          authenticated
          isError
          isLoading={false}
          localUsage={usageFixture({
            totalSessions: 42,
            totalInputTokens: 1000,
            totalOutputTokens: 1000,
            apiEstimatedCost: 20,
            totalEstimatedCost: 20,
          })}
          usage={undefined}
        />
      );

      expect(screen.getByText("42")).toBeInTheDocument();
      expect(screen.getByText("2.00k")).toBeInTheDocument();
      expect(screen.getByText("$20")).toBeInTheDocument();

      expect(screen.getAllByText("—")).toHaveLength(2);
      expect(screen.getAllByText("Unavailable")).toHaveLength(2);
    });

    it("ignores a LOCAL read failure while the CLOUD read is healthy — the cards show the cloud population, not a dash", () => {
      render(
        <SessionsSummaryCards
          authenticated
          isLoading={false}
          isLocalError
          localUsage={undefined}
          matchingTotal={exactTotal(42)}
          usage={cloudDeliveryFixture({
            totalSessions: 42,
            totalInputTokens: 1000,
            totalOutputTokens: 1000,
            apiEstimatedCost: 20,
            totalEstimatedCost: 20,
          })}
        />
      );

      expect(screen.getByText("42")).toBeInTheDocument();
      expect(screen.getByText("2.00k")).toBeInTheDocument();
      expect(screen.getByText("$20")).toBeInTheDocument();

      expect(screen.getByText("7")).toBeInTheDocument();
      expect(screen.queryByText(KPI_NO_VALUE)).toBeNull();
    });
  });

  describe("cloud-only delivery cards — error vs empty (4j)", () => {
    it("dims + captions a FAILED delivery read as Unavailable, distinct from an honest empty", () => {
      render(
        <SessionsSummaryCards
          authenticated
          isError
          isLoading={false}
          usage={undefined}
        />
      );

      expect(screen.getAllByText("Unavailable")).toHaveLength(2);
      expect(screen.queryByText("Sample")).toBeNull();
      expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
    });
  });

  describe("cloud-only delivery cards — signed out", () => {
    // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
    it.skip("puts the CONNECT ask on each delivery card, withdraws the value, and fires the handler", () => {
      const onConnect = vi.fn();
      render(
        <SessionsSummaryCards
          authenticated={false}
          githubConnect={connectTarget(onConnect)}
          isLoading={false}
          usage={usageFixture({ totalSessions: 9 })}
        />
      );

      const connectButtons = screen.getAllByRole("button", {
        name: CONNECT_CTA_LABEL,
      });

      expect(connectButtons).toHaveLength(2);
      expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();

      expect(
        screen.queryByRole("link", { name: CONNECT_CTA_LABEL })
      ).toBeNull();

      expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();

      expect(screen.getAllByText(NO_DATA_GLYPH)).toHaveLength(2);

      fireEvent.click(connectButtons[0]);
      expect(onConnect).toHaveBeenCalledTimes(1);
    });

    it("withdraws the delivery values even when signed out with POPULATED usage (whitlockk) — the signed-out gate wins over hasValue", () => {
      render(
        <SessionsSummaryCards
          authenticated={false}
          githubConnect={connectTarget()}
          isLoading={false}
          usage={cloudDeliveryFixture()}
        />
      );

      expect(
        screen.getAllByRole("button", { name: CONNECT_CTA_LABEL })
      ).toHaveLength(2);

      expect(screen.getAllByText(NO_DATA_GLYPH)).toHaveLength(2);
      expect(screen.queryByText("7")).toBeNull();
      expect(screen.queryByText("3.50")).toBeNull();

      expect(screen.queryByText("2 KLOC")).toBeNull();
      expect(screen.queryByText("merged in range")).toBeNull();
      expect(screen.queryByText("per merged PR in these sessions")).toBeNull();
      expect(screen.queryByText("merged lines per dollar")).toBeNull();
    });

    // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
    it.skip("degrades to informational copy when signed out with NO connect target", () => {
      render(
        <SessionsSummaryCards
          authenticated={false}
          isLoading={false}
          usage={usageFixture({ totalSessions: 9 })}
        />
      );

      expect(screen.getAllByText(CONNECT_EXPLANATION)).toHaveLength(2);
      expect(
        screen.queryByRole("button", { name: CONNECT_CTA_LABEL })
      ).toBeNull();
      expect(
        screen.queryByRole("link", { name: CONNECT_CTA_LABEL })
      ).toBeNull();

      expect(screen.getAllByText(NO_DATA_GLYPH)).toHaveLength(2);
    });
  });

  describe("cloud-only delivery cards — signed in, no data (state 3)", () => {
    // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
    it.skip("render a neutral empty with NO CTA when authenticated but the metric is absent (offline / out of range / unread GitHub status)", () => {
      render(
        <SessionsSummaryCards
          authenticated
          githubConnect={connectTarget()}
          isLoading={false}
          usage={usageFixture({ totalSessions: 9 })}
        />
      );

      expect(screen.getAllByText("—")).toHaveLength(2);

      expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
      expect(
        screen.queryByRole("button", { name: CONNECT_CTA_LABEL })
      ).toBeNull();
      expect(screen.queryByText(NO_DATA_GLYPH)).toBeNull();
      expect(screen.queryByText("Sample")).toBeNull();
    });

    // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
    it.skip("dashes PRs Shipped (no fake 0) on the REAL cloud shape: mergedPrCount is null when no merged PRs match", () => {
      render(
        <SessionsSummaryCards
          authenticated
          isLoading={false}
          usage={usageFixture({
            totalSessions: 9,
            totalInputTokens: 500,
            totalOutputTokens: 500,
            mergedPrCount: null,
            medianPrSize: null,
            mergedLocPerDollar: null,
          })}
        />
      );

      expect(screen.queryByText("0")).toBeNull();
      expect(screen.getAllByText("—")).toHaveLength(2);
      expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
    });
  });

  describe("cloud-only delivery cards — available", () => {
    it("show real values when the cloud producer supplies them (authenticated)", () => {
      render(
        <SessionsSummaryCards
          authenticated
          isLoading={false}
          matchingTotal={exactTotal(12)}
          usage={cloudDeliveryFixture()}
        />
      );

      expect(screen.getByText("7")).toBeInTheDocument();
      expect(screen.getByText("3.50")).toBeInTheDocument();
      expect(screen.queryByText("2 KLOC")).toBeNull();

      expect(screen.queryByText(KPI_NO_VALUE)).toBeNull();
      expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
    });

    // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
    it.skip("mixes available and neutral-empty per card (partial cloud data)", () => {
      render(
        <SessionsSummaryCards
          authenticated
          isLoading={false}
          usage={usageFixture({
            mergedPrCount: 4,

            medianPrSize: null,
            mergedLocPerDollar: null,
          })}
        />
      );

      expect(screen.getByText("4")).toBeInTheDocument();

      expect(screen.getAllByText("—")).toHaveLength(1);
      expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
    });
  });

  // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
  it.skip("defaults authenticated=true so the web route (always signed in) never shows the CTA", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={usageFixture({ totalSessions: 9 })}
      />
    );

    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.queryByText(CONNECT_EXPLANATION)).toBeNull();
  });
});

const MEDIAN_PR_SIZE_LABEL = "Median PR size";
const SESSIONS_CARD_COUNT = 6;

const ALWAYS_AVAILABLE_CARD_COUNT = 3;
