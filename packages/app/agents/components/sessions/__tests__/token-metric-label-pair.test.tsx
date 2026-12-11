import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import type { SessionSummaryDeltas } from "@repo/app/agents/lib/session-summary-deltas";
import { MatchingTotalPhase } from "@repo/app/shared/lib/matching-total";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  renderCanonicalSessionDetails,
  sessionDetailsValue,
} from "../../detail/__tests__/session-details-test-helpers";
import { createAgentSessionDetailFixture } from "../../detail/agent-session-detail-fixtures";
import { SESSION_TIMELINE_TOTAL_TOKENS_UNIT } from "../../detail/session-property-labels";
import { TOTAL_TOKENS_METRIC_CARD_LABEL } from "../sessions-summary-card-labels";
import { SessionsSummaryCards } from "../sessions-summary-cards";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const INPUT_TOKENS = 1000;
const OUTPUT_TOKENS = 500;
const CACHE_READ_TOKENS = 9_000_000;
const CACHE_WRITE_TOKENS = 200_000;
const UNCACHED_ONLY_RENDER = "1.50k";
const ALL_FOUR_RENDER = "9.20M";
const TILE_NO_VALUE_GLYPH = "—";

const SESSIONS_DELTA_TEXT = "+12%";
const TOKENS_DELTA_TEXT = "+37%";
const BOTH_TILE_DELTAS: SessionSummaryDeltas = {
  label: "vs. prior 30 days",
  sessions: { delta: 12, deltaPolarity: MetricPolarity.HigherIsBetter },
  tokens: { delta: 37, deltaPolarity: MetricPolarity.HigherIsBetter },
};

function oneSessionUsage(): AgentSessionUsageSummary {
  return {
    viewerScope: AgentSessionViewerScope.Organization,
    totalSessions: 1,
    earliestSessionAt: null,
    latestSessionAt: null,
    totalInputTokens: INPUT_TOKENS,
    totalOutputTokens: OUTPUT_TOKENS,
    totalCacheReadTokens: CACHE_READ_TOKENS,
    totalCacheWriteTokens: CACHE_WRITE_TOKENS,
    totalEstimatedCost: 42,
    subscriptionEstimatedCost: 0,
    apiEstimatedCost: 42,
    byUser: [],
    byModel: [],
    byHarness: [],
    byRepository: [],
    lastSyncTargets: [],
  };
}

function cardFor(label: string): HTMLElement {
  const card = screen.getByText(label).closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) {
    throw new Error(`No metric card found for label "${label}"`);
  }
  return card;
}

describe("ISS-7175: the list tile and the detail row report one token sum", () => {
  it("the Total tokens tile counts cache, not just the uncached pair", () => {
    render(
      <SessionsSummaryCards isLoading={false} usage={oneSessionUsage()} />
    );

    const tile = within(cardFor(TOTAL_TOKENS_METRIC_CARD_LABEL));
    expect(tile.getByText(ALL_FOUR_RENDER)).toBeInTheDocument();
    expect(screen.queryByText(UNCACHED_ONLY_RENDER)).toBeNull();
    expect(
      screen.queryByText(
        (
          INPUT_TOKENS +
          OUTPUT_TOKENS +
          CACHE_READ_TOKENS +
          CACHE_WRITE_TOKENS
        ).toLocaleString()
      )
    ).toBeNull();
  });

  it("the detail row prints the four counters that add up to the tile", () => {
    renderCanonicalSessionDetails(
      createAgentSessionDetailFixture({
        inputTokens: INPUT_TOKENS,
        outputTokens: OUTPUT_TOKENS,
        cacheReadTokens: CACHE_READ_TOKENS,
        cacheWriteTokens: CACHE_WRITE_TOKENS,
        tokensIn: INPUT_TOKENS,
        tokensOut: OUTPUT_TOKENS,
        cache: CACHE_READ_TOKENS,
        cacheWrite: CACHE_WRITE_TOKENS,
      })
    );
    for (const [label, figure] of [
      ["Input tokens", "1,000"],
      ["Output tokens", "500"],
      ["Cache read tokens", "9,000,000"],
      ["Cache write tokens", "200,000"],
    ]) {
      expect(sessionDetailsValue(label).textContent).toBe(figure);
    }
  });

  it("dashes the tile on a corrupt counter instead of printing a wrong total", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={{ ...oneSessionUsage(), totalCacheReadTokens: -1 }}
      />
    );

    const tile = within(cardFor(TOTAL_TOKENS_METRIC_CARD_LABEL));
    expect(tile.getByText(TILE_NO_VALUE_GLYPH)).toBeInTheDocument();
    expect(screen.queryByText("202k")).toBeNull();
  });

  it("drops the tokens chip when the tile dashes, without silencing its rowmate", () => {
    render(
      <SessionsSummaryCards
        deltas={BOTH_TILE_DELTAS}
        isLoading={false}
        matchingTotal={{ phase: MatchingTotalPhase.Exact, total: 1 }}
        usage={{ ...oneSessionUsage(), totalCacheReadTokens: -1 }}
      />
    );

    const tile = within(cardFor(TOTAL_TOKENS_METRIC_CARD_LABEL));
    expect(tile.getByText(TILE_NO_VALUE_GLYPH)).toBeInTheDocument();
    expect(screen.queryByText(TOKENS_DELTA_TEXT)).toBeNull();
    expect(screen.getByText(SESSIONS_DELTA_TEXT)).toBeInTheDocument();
    expect(tile.queryByText("input + output + cache")).toBeNull();
  });

  it("names the SUM on the two elements that show a sum, and only those", () => {
    expect(TOTAL_TOKENS_METRIC_CARD_LABEL).toBe("Total tokens");
    expect(SESSION_TIMELINE_TOTAL_TOKENS_UNIT).toBe("total tokens");
    expect(SESSION_TIMELINE_TOTAL_TOKENS_UNIT.toLowerCase()).toBe(
      TOTAL_TOKENS_METRIC_CARD_LABEL.toLowerCase()
    );

    renderCanonicalSessionDetails(createAgentSessionDetailFixture());
    for (const label of [
      "Input tokens",
      "Output tokens",
      "Cache read tokens",
      "Cache write tokens",
    ]) {
      expect(screen.getByRole("group", { name: label })).toBeVisible();
      expect(label).not.toBe(TOTAL_TOKENS_METRIC_CARD_LABEL);
    }
  });
});
