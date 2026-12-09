import { createSessionTableRowFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SessionsListGridV2 } from "@repo/app/agents/components/sessions/sessions-list-grid-v2";
import { SORT_OPTIONS as SESSIONS_SORT_OPTIONS } from "@repo/app/agents/components/sessions/sessions-list-surface-rows";
import { BRANCH_ROW_A } from "@repo/app/branches/components/__tests__/branches-list-rows.fixtures";
import { branchesListSurfaceV2SummaryPropsFixture } from "@repo/app/branches/components/__tests__/branches-list-surface-v2-props.fixtures";
import { branchesToolbarPropsFixture } from "@repo/app/branches/components/__tests__/branches-toolbar-props.fixtures";
import { BranchesListSurfaceV2 } from "@repo/app/branches/components/branches-list-surface-v2";
import {
  BRANCH_NAME_COLUMN_ID,
  branchColumnLabel,
} from "@repo/app/branches/lib/branch-column-view-model";
import { RankInteractionMode } from "@repo/app/documents/components/table/sort-keys";
import {
  mountProjectArtifactList,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
} from "@repo/app/projects/components/__tests__/support/project-artifact-list-live-harness";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { LEADING_COLUMN_DATA_ID } from "@repo/design-system/lib/grid-table-v2-rows";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentsGridGroupsBody } from "../../../documents/components/table/documents-grid-groups-body";
import { makeProjectSummaryRow } from "../../../projects/__tests__/project-summary-row-fixtures";
import { ProjectsTable } from "../../../projects/components/projects-table";
import { NAME_SORT_OPTIONS } from "../../lib/sort-comparators";
import { PageUrlNavigation } from "../../test-fixtures/page-url-navigation";
import { listRow } from "../generic-artifact-surface/preview/components/__tests__/support/list-controller-harness";
import { useGenericArtifactListController } from "../generic-artifact-surface/preview/components/artifact-list-shell-controller";
import { GenericArtifactListView } from "../generic-artifact-surface/preview/components/artifact-shells";
import { ArtifactKind } from "../generic-artifact-surface/preview/fixtures";
import { LIST_LEAD_COLUMN_LABEL } from "../list-lead-column-label";
import { buildSortOptions } from "../table-toolbar-controls";

const mocks = projectArtifactListMocks();

afterEach(cleanup);
beforeEach(() => {
  resetProjectArtifactListMocks();
  mocks.realView = true;
});

function withGridview(ui: ReactElement) {
  return (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      {ui}
    </FeatureFlagAdapterProvider>
  );
}

function ArtifactPage({ kind }: { kind: ArtifactKind }) {
  const controller = useGenericArtifactListController({
    artifacts: [listRow("one", { kind })],
    controlledArtifacts: true,
    onOpenArtifact: vi.fn(),
  });
  return <GenericArtifactListView controller={controller} host={{}} />;
}

function SessionsPage() {
  stubContainerWidthPx(1400);
  return (
    <SessionsListGridV2
      columnOrder={[]}
      columns={[]}
      columnWidths={{}}
      gridTemplateColumns="240px"
      headerActions={{ getFilterContent: () => null, onGroup: () => undefined }}
      items={[createSessionTableRowFixture({ id: "ses-1" })]}
      leadingColumnWidth={240}
      mode="expanded"
      onColumnWidthChange={() => undefined}
      onLeadingColumnWidthChange={() => undefined}
      onSort={() => undefined}
      renderCell={() => null}
      renderLead={(row) => <span>{row.name}</span>}
      showGroupCounts={false}
      sortBy={null}
      sortDir="asc"
    />
  );
}

function BranchesPage() {
  const visibleColumns = new Set(["owner"]);
  const rows = [BRANCH_ROW_A];
  return (
    <BranchesListSurfaceV2
      allRows={rows}
      hasActiveFilters={false}
      hasWindow={false}
      isError={false}
      isPending={false}
      isPlaceholderData={false}
      items={rows}
      onPageChange={() => undefined}
      onPageSizeChange={() => undefined}
      onRetry={() => undefined}
      onShowAllTime={() => undefined}
      onSort={() => undefined}
      page={0}
      pageSize={25}
      sortBy="lastActivity"
      sortDir="desc"
      {...branchesListSurfaceV2SummaryPropsFixture()}
      toolbar={branchesToolbarPropsFixture({ rows, visibleColumns })}
      total={rows.length}
      totalPages={1}
      visibleColumns={visibleColumns}
    />
  );
}

function DocumentsGridPage() {
  const navigation = createMemoryNavigation({
    initialPath: "/documents",
    orgSlug: "org",
  });
  return (
    <NavigationProvider adapter={navigation.adapter}>
      <DocumentsGridGroupsBody
        allSelected={false}
        isNested={false}
        items={[]}
        leadingSortOptions={[]}
        onClearSort={vi.fn()}
        onRenderedItemsChange={vi.fn()}
        onSelectAll={vi.fn()}
        onSelectionChange={vi.fn()}
        onSort={vi.fn()}
        parentMap={new Map()}
        rankInteractionMode={RankInteractionMode.DisabledGrouped}
        renderRowContextMenu={() => null}
        rowExpansion={{ isExpanded: () => true, setExpanded: vi.fn() }}
        selectedIds={new Set()}
        selectMode={false}
        showCheckbox={false}
        someSelected={false}
        sortBy={null}
        sortDir="asc"
        visibleColumns={[DocumentColumn.Type]}
      />
    </NavigationProvider>
  );
}

function ProjectsPage() {
  stubContainerWidthPx(1400);
  const navigation = createMemoryNavigation({
    initialPath: "/projects",
    orgSlug: "org",
  });
  return (
    <NavigationProvider adapter={navigation.adapter}>
      <ProjectsTable
        rows={[makeProjectSummaryRow({ id: "p-1", name: "One" })]}
      />
    </NavigationProvider>
  );
}

const PAGES: ReadonlyArray<{ name: string; render: () => ReactElement }> = [
  {
    name: "Documents",
    render: () => withGridview(<ArtifactPage kind={ArtifactKind.Document} />),
  },
  {
    name: "Issues",
    render: () => withGridview(<ArtifactPage kind={ArtifactKind.Issue} />),
  },
  { name: "Documents (older grid)", render: () => <DocumentsGridPage /> },
  { name: "Sessions", render: () => withGridview(<SessionsPage />) },
  { name: "Branches", render: () => withGridview(<BranchesPage />) },
  { name: "Projects", render: () => withGridview(<ProjectsPage />) },
];

async function leadColumnHeader(): Promise<HTMLElement> {
  const headers = await screen.findAllByRole("columnheader");
  const lead = headers.find(
    (header) => header.getAttribute("data-column-id") === LEADING_COLUMN_DATA_ID
  );
  if (!lead) {
    throw new Error("no lead column header rendered");
  }
  return lead;
}

describe("ISS-13017 list page lead column parity", () => {
  it.each(PAGES)(
    "$name names its first column with the shared label",
    async ({ render: build }) => {
      render(build(), { wrapper: PageUrlNavigation });
      expect(
        within(await leadColumnHeader()).getByText(LIST_LEAD_COLUMN_LABEL, {
          exact: true,
        })
      ).toBeInTheDocument();
    }
  );

  it("Project Detail names its first column with the shared label", async () => {
    mocks.realView = true;
    mountProjectArtifactList("group=none");
    expect(
      within(await leadColumnHeader()).getByText(LIST_LEAD_COLUMN_LABEL, {
        exact: true,
      })
    ).toBeInTheDocument();
  });

  it("offers the lead column in every page's Sort menu under the shared label", () => {
    expect(buildSortOptions([], [], {})[0]).toEqual({
      id: "name",
      label: LIST_LEAD_COLUMN_LABEL,
    });
    expect(SESSIONS_SORT_OPTIONS[0]).toEqual({
      id: "name",
      label: LIST_LEAD_COLUMN_LABEL,
    });
    expect(branchColumnLabel(BRANCH_NAME_COLUMN_ID)).toBe(
      LIST_LEAD_COLUMN_LABEL
    );
    expect(NAME_SORT_OPTIONS[0]).toEqual({
      key: "title",
      label: LIST_LEAD_COLUMN_LABEL,
    });
  });
});
