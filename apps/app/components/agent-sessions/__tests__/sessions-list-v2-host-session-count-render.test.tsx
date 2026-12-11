import {
  type AgentSessionListItem,
  type AgentSessionUsageSummary,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import { SessionGroupBy } from "@repo/app/agents/lib/session-grouping";
import { SessionsListReadState } from "@repo/app/agents/lib/sessions-list-read-state";
import { SESSION_COUNT_SITE } from "@repo/app/shared/counts/session-count-population-reconciliation";
import { SESSION_COUNT_SITE_DECLARING_MODULES } from "@repo/app/shared/counts/session-count-render-site";
import {
  DEFAULT_DATE_RANGE,
  formatNumber,
} from "@repo/app/shared/lib/format-utils";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSIONS_LIST_FOOTER_COUNT_SITE,
  SessionsListV2Host,
} from "@/components/agent-sessions/sessions-list-v2-host";

vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({ data: [], isError: false, isPending: false }),
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock(
  "@repo/app/agents/components/sessions/use-sessions-registered-bulk-actions",
  () => ({
    useSessionsRegisteredBulkActions: () => ({
      actions: [],
      confirmationDialog: "TEST ONLY: Web confirmation slot",
    }),
  })
);

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const HOST_MODULE =
  "apps/app/components/agent-sessions/sessions-list-v2-host.tsx";
const SERVER_TOTAL = 240;
const PAGE_SIZE = 25;
const WIDE_CONTAINER_PX = 1440;

const ITEMS: readonly AgentSessionListItem[] = [
  createAgentSessionListItemFixture({ id: "ses-1", name: "agent/one" }),
  createAgentSessionListItemFixture({ id: "ses-2", name: "agent/two" }),
];

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("ISS-10660: the web Sessions host draws the org list count", () => {
  it("is the module the registry names for the site it declares", () => {
    expect(SESSIONS_LIST_FOOTER_COUNT_SITE).toBe(
      SESSION_COUNT_SITE.SessionsListFooterOrg
    );
    expect(
      SESSION_COUNT_SITE_DECLARING_MODULES[SESSIONS_LIST_FOOTER_COUNT_SITE]
    ).toContain(HOST_MODULE);
  });

  it("renders the server total it is handed, not the rows loaded", () => {
    restoreContainerWidth = stubContainerWidthPx(WIDE_CONTAINER_PX);
    render(
      <SessionsListV2Host
        getSessionHref={(item) => `/acme/sessions/${item.id}`}
        hostView={{
          dateRange: DEFAULT_DATE_RANGE,
          facets: DEFAULT_SESSION_FACET_FILTERS,
          groupBy: SessionGroupBy.None,
          page: 0,
          scopeUserId: null,
          search: "",
          secondarySorts: [],
          sortDir: "asc",
          sortKey: null,
          visibleColumns: new Set(["status"]),
        }}
        isListPending={false}
        items={ITEMS}
        listReadState={SessionsListReadState.Settled}
        onHostViewChange={vi.fn()}
        pageSize={PAGE_SIZE}
        summaryIsLoading={false}
        total={SERVER_TOTAL}
        usage={usageWithTotal(SERVER_TOTAL)}
      />,
      { wrapper: AppCoreStoryProviders }
    );

    expect(screen.getByText(formatNumber(SERVER_TOTAL))).toBeInTheDocument();
    expect(
      screen.getByText("TEST ONLY: Web confirmation slot")
    ).toBeInTheDocument();
  });
});

function usageWithTotal(totalSessions: number): AgentSessionUsageSummary {
  return {
    viewerScope: AgentSessionViewerScope.Organization,
    totalSessions,
    earliestSessionAt: null,
    latestSessionAt: null,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    subscriptionEstimatedCost: 0,
    apiEstimatedCost: 0,
    mergedPrCount: 0,
    mergedLocPerDollar: null,
    byUser: [],
    byModel: [],
    byHarness: [],
    byRepository: [],
    lastSyncTargets: [],
  };
}
