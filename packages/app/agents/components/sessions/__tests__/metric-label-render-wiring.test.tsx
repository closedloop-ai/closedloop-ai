import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  TOTAL_ESTIMATED_COST_ALIAS_LABEL,
  TOTAL_ESTIMATED_COST_COPY,
} from "@repo/api/src/types/total-estimated-cost-copy";
import { TOTAL_TOKENS_LABEL } from "@repo/api/src/types/total-tokens-copy";
import {
  LOC_PER_DOLLAR_LABEL,
  MERGED_LOC_PER_DOLLAR_LABEL,
} from "@repo/api/src/utils/loc-per-dollar";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { SESSIONS_COST_COLUMN_ID } from "../../../lib/sessions-table-columns";
import { SESSIONS_COLUMN_LABELS } from "../../../lib/sessions-total-estimated-cost-columns";
import { renderCanonicalSessionDetails } from "../../detail/__tests__/session-details-test-helpers";
import { createAgentSessionDetailFixture } from "../../detail/agent-session-detail-fixtures";
import { SessionsTable } from "../session-detail-table";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import { SessionsSummaryCards } from "../sessions-summary-cards";
import { useSessionsListColumns } from "../use-sessions-list-columns";

function costAndTokensUsageFixture(): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      totalSessions: 12,
      totalEstimatedCost: 18_855,
      subscriptionEstimatedCost: -1,
      apiEstimatedCost: 16_825,
      meteredEstimatedCost: 42,
      unknownEstimatedCost: 16_783,
      totalInputTokens: 1000,
      totalOutputTokens: 500,
      totalCacheReadTokens: 200,
      totalCacheWriteTokens: 50,
    }
  );
}

function locPerDollarUsageFixture(): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      totalSessions: 12,
      mergedPrCount: 7,
      mergedLocPerDollar: 3.5,
    }
  );
}

describe("SessionsSummaryCards -> AlwaysAvailableCards: Cost + Total tokens labels (ISS-10667 / ISS-10636)", () => {
  it("gate on: Cost still headlines the card alias and Tokens reads sentence case", () => {
    render(
      <AppCoreStoryProviders enabledFlags={[]}>
        <SessionsSummaryCards
          authenticated
          isLoading={false}
          usage={costAndTokensUsageFixture()}
        />
      </AppCoreStoryProviders>
    );

    expect(
      screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeInTheDocument();
    expect(screen.getByText(TOTAL_TOKENS_LABEL)).toBeInTheDocument();
  });
});

describe("SessionsSummaryCards: LOC/$ card label (ISS-10667)", () => {
  it("gate on: reads the canonical merged phrase", () => {
    render(
      <AppCoreStoryProviders enabledFlags={[]}>
        <SessionsSummaryCards
          authenticated
          isLoading={false}
          usage={locPerDollarUsageFixture()}
        />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText(MERGED_LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(LOC_PER_DOLLAR_LABEL)).not.toBeInTheDocument();
  });
});

describe("SessionsSummaryCardsLoading (via SessionsSummaryCards, isLoading): card labels (ISS-10667)", () => {
  it("gate on: spells every card the way the settled strip will, before data lands", () => {
    render(
      <AppCoreStoryProviders enabledFlags={[]}>
        <SessionsSummaryCards authenticated isLoading usage={undefined} />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText(MERGED_LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
    expect(screen.getByText(TOTAL_TOKENS_LABEL)).toBeInTheDocument();
    expect(
      screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeInTheDocument();
  });
});

function renderName(row: SessionTableRow, className: string) {
  return (
    <a className={className} href={`/sessions/${row.id}`}>
      {row.name}
    </a>
  );
}

describe("SessionsTable: Cost column header (ISS-10636)", () => {
  it("header reads the canonical dollar phrase with no flag enabled", () => {
    render(
      <AppCoreStoryProviders>
        <SessionsTable items={[]} mode="expanded" renderName={renderName} />
      </AppCoreStoryProviders>
    );

    expect(
      screen.getByText(TOTAL_ESTIMATED_COST_COPY.label)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(SESSIONS_COLUMN_LABELS[SESSIONS_COST_COLUMN_ID])
    ).not.toBeInTheDocument();
  });
});

describe("Canonical Session Details: ratio row label (ISS-10667)", () => {
  it("gate on: reads the canonical merged phrase", () => {
    renderCanonicalSessionDetails(createAgentSessionDetailFixture());

    expect(screen.getByText(MERGED_LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
  });
});

function columnsWrapper(enabledFlags: readonly string[]) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AppCoreStoryProviders enabledFlags={enabledFlags}>
        {children}
      </AppCoreStoryProviders>
    );
  };
}

function renderCostColumnLabel(
  enabledFlags: readonly string[]
): string | undefined {
  const { result } = renderHook(
    () =>
      useSessionsListColumns({
        customFieldColumns: [],
        favoritesEnabled: false,
        isServerDriven: false,
        seamRenderers: new Map(),
        showAddField: false,
        visibleColumnIds: new Set([SESSIONS_COST_COLUMN_ID]),
      }),
    { wrapper: columnsWrapper(enabledFlags) }
  );
  return result.current.columns.find(
    (column) => column.id === SESSIONS_COST_COLUMN_ID
  )?.label;
}

describe("useSessionsListColumns: Cost column label (ISS-10636)", () => {
  it("resolves the canonical dollar phrase with no flag enabled", () => {
    expect(renderCostColumnLabel([])).toBe(TOTAL_ESTIMATED_COST_COPY.label);
  });
});
