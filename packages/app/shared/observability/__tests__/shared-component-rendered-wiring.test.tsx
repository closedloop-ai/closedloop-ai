import {
  SharedAnalyticsComponent,
  type SharedAnalyticsComponent as SharedAnalyticsComponentType,
  Surface,
  SurfaceAnalyticsEvent,
} from "@repo/api/src/types/surface-analytics";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentSessionShellView } from "../../../agents/components/detail/agent-session-shell-view";
import { SessionsListSurfaceV2 } from "../../../agents/components/sessions/sessions-list-surface-v2";
import { BranchShellView } from "../../../branches/components/branch-shell-view";
import { BranchesListSurfaceV2 } from "../../../branches/components/branches-list-surface-v2";
import { BranchCohortNoticeKind } from "../../../branches/lib/branch-cohort-transparency";
import { DEFAULT_BRANCH_FILTERS } from "../../../branches/lib/branch-row";
import { FeatureFlagAdapterProvider } from "../../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../feature-flags/static-feature-flag-adapter";
import { AppCoreStoryProviders } from "../../storybook/decorators";
import { SurfaceAnalyticsProvider } from "../surface-analytics-context";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const capture = vi.fn();
const CONNECTED_BRANCHES_STALL_CTA = {
  signals: {
    hasAccount: true,
    isGitHubConnected: true,
  },
} as const;

function mountTracked(
  children: React.ReactNode,
  enabledFlags: readonly string[] = []
) {
  return render(
    <AppCoreStoryProviders>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
      >
        <SurfaceAnalyticsProvider capture={capture} surface={Surface.Web}>
          {children}
        </SurfaceAnalyticsProvider>
      </FeatureFlagAdapterProvider>
    </AppCoreStoryProviders>
  );
}

function renderedEventFor(component: SharedAnalyticsComponentType) {
  return [
    SurfaceAnalyticsEvent.SharedComponentRendered,
    { component, surface: Surface.Web },
  ] as const;
}

describe("shared_component_rendered production wiring", () => {
  beforeEach(() => {
    capture.mockClear();
  });

  it("SessionsListSurfaceV2 emits on mount", () => {
    mountTracked(<SessionsListSurfaceV2 rows={[]} usage={undefined} />);
    expect(capture).toHaveBeenCalledWith(
      ...renderedEventFor(SharedAnalyticsComponent.SessionsListSurfaceV2)
    );
  });

  it("BranchesListSurfaceV2 emits on mount", () => {
    mountTracked(
      <BranchesListSurfaceV2
        allRows={[]}
        cohortNotice={{ kind: BranchCohortNoticeKind.Hidden, total: 0 }}
        hasActiveFilters={false}
        hasWindow={false}
        isError={false}
        isPending={false}
        isPlaceholderData={false}
        items={[]}
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
        onRetry={vi.fn()}
        onShowAllTime={vi.fn()}
        onSort={vi.fn()}
        onSummaryRetry={vi.fn()}
        page={0}
        pageSize={25}
        sortBy="lastActivity"
        sortDir="desc"
        stallCta={CONNECTED_BRANCHES_STALL_CTA}
        summaryAnalyticsErrored={false}
        summaryCards={undefined}
        summaryCardsErrored={false}
        summaryCardsPending={false}
        summaryCardsReloading={false}
        toolbar={{
          dateRange: "7d",
          filters: DEFAULT_BRANCH_FILTERS,
          onDateRangeChange: vi.fn(),
          onFiltersChange: vi.fn(),
          onToggleColumn: vi.fn(),
          rows: [],
          visibleColumns: new Set(),
        }}
        total={0}
        totalPages={0}
        visibleColumns={new Set()}
      />
    );
    expect(capture).toHaveBeenCalledWith(
      ...renderedEventFor(SharedAnalyticsComponent.BranchesListSurfaceV2)
    );
  });

  it("AgentSessionDetailView emits on mount", () => {
    mountTracked(<AgentSessionShellView backHref="/sessions" isLoading />);
    expect(capture).toHaveBeenCalledWith(
      ...renderedEventFor(SharedAnalyticsComponent.AgentSessionDetailView)
    );
  });

  it("BranchDetailPage emits on mount", () => {
    mountTracked(
      <BranchShellView
        backHref="/branches"
        branchId="branch-1"
        isError={false}
        isLoading
      />
    );
    expect(capture).toHaveBeenCalledWith(
      ...renderedEventFor(SharedAnalyticsComponent.BranchDetailPage)
    );
  });
});
