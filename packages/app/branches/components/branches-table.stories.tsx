import { UNIVERSAL_ARTIFACT_STATUS_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import {
  BranchDataState,
  BranchTagAvailability,
} from "@repo/api/src/types/branch";
import { BranchesListToolbarV2 } from "@repo/app/branches/components/branches-list-toolbar-v2";
import { BranchesTable } from "@repo/app/branches/components/branches-table";
import { useBranchViewState } from "@repo/app/branches/hooks/use-branch-view-state";
import { BRANCH_PAGE_SIZE } from "@repo/app/branches/lib/branch-filter-params";
import {
  type BranchFilters,
  type BranchRow,
  BranchRowStatus,
  DEFAULT_BRANCH_FILTERS,
  filterBranchRows,
  RENDER_MISSING,
  RENDER_UNATTRIBUTED,
} from "@repo/app/branches/lib/branch-row";
import { BRANCH_SAMPLE_ROWS } from "@repo/app/branches/lib/branch-sample-data";
import {
  type BranchSortDir,
  type BranchSortKey,
  sortBranchRows,
} from "@repo/app/branches/lib/branch-sort-group";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { Meta, StoryObj } from "@storybook/react";
import { useMemo, useState } from "react";

const meta = {
  title: "Composites v1.0/Branches/Branches Table",
  component: BranchesTable,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof BranchesTable>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { items: BRANCH_SAMPLE_ROWS },
  render: (args) => (
    <main className="h-[400px] overflow-auto">
      <BranchesTable {...args} />
    </main>
  ),
};

export const UniversalArtifactStatus: Story = {
  args: { items: BRANCH_SAMPLE_ROWS },
  parameters: {
    appCore: { enabledFlags: [] },
  },
  render: (args) => (
    <main className="h-[400px] overflow-auto">
      <BranchesTable {...args} />
    </main>
  ),
};

const APPROVED_ROW: BranchRow = {
  ...BRANCH_SAMPLE_ROWS[0]!,
  id: "approved-default",
  branchName: "codex/branches-list-ui",
  repo: "closedloop-ai/closedloop-ai",
  owner: "Daveth Oakhurst",
  ownerKey: "github:daveth",
  collaborators: [
    { key: "github:kerensa", name: "Kerensa Whitlock" },
    { key: "github:alex", name: "Alex Morgan" },
  ],
  tags: [{ id: "tag-ui", name: "UI", color: "blue" }],
  tagAvailability: BranchTagAvailability.Available,
};

export const ApprovedDefault: Story = {
  args: { approved: true, includePriorityColumn: true, items: [APPROVED_ROW] },
};

export const ApprovedAwaitingSync: Story = {
  args: {
    approved: true,
    includePriorityColumn: true,
    items: [
      {
        ...APPROVED_ROW,
        id: "approved-awaiting-sync",
        branchName: "agent/embeddings-store-reindex",
        dataState: BranchDataState.AwaitingSync,
      },
      {
        ...APPROVED_ROW,
        id: "approved-ready",
        branchName: "fix/branch-table-accessibility",
        dataState: BranchDataState.Ready,
      },
    ],
  },
};

export const ApprovedUnenriched: Story = {
  args: {
    approved: true,
    includePriorityColumn: true,
    items: [
      {
        ...APPROVED_ROW,
        id: "approved-unenriched",
        repo: RENDER_MISSING,
        owner: RENDER_UNATTRIBUTED,
        additions: null,
        deletions: null,
        lastActivityAt: undefined,
        tags: [],
        tagAvailability: BranchTagAvailability.Unavailable,
      },
    ],
  },
};

export const ApprovedManyCollaborators: Story = {
  args: {
    approved: true,
    includePriorityColumn: true,
    items: [
      {
        ...APPROVED_ROW,
        collaborators: ["Kerensa", "Alex", "Sam", "Taylor", "Jordan"].map(
          (name) => ({ key: `github:${name.toLowerCase()}`, name })
        ),
      },
    ],
  },
};

export const ApprovedTagsReadOnly: Story = {
  args: {
    approved: true,
    includePriorityColumn: true,
    items: [APPROVED_ROW],
    tagsReadOnly: true,
  },
};

const NET_NEW_LOCAL_ROW: BranchRow = {
  id: "local::wip-no-github",
  branchName: "wip/no-github-enrichment",
  baseBranch: RENDER_MISSING,
  repo: RENDER_MISSING,
  owner: RENDER_UNATTRIBUTED,
  status: BranchRowStatus.Draft,
  prNumber: null,
  prTitle: null,
  prUrl: null,
  prState: null,
  checksPassed: null,
  checksTotal: null,
  checksStatus: null,
  behind: null,
  ahead: null,
  additions: null,
  deletions: null,
  sessionCount: 2,
  commentCount: null,
  lastActivityLabel: "10m ago",
};

export const MissingGitHubData: Story = {
  args: { items: [NET_NEW_LOCAL_ROW, ...BRANCH_SAMPLE_ROWS.slice(0, 2)] },
  render: (args) => (
    <main className="h-[400px] overflow-auto">
      <BranchesTable {...args} />
    </main>
  ),
};

export const WithToolbar: Story = {
  args: { items: BRANCH_SAMPLE_ROWS },
  render: () => <WithToolbarStory />,
};

function WithToolbarStory() {
  const {
    sortKey,
    sortDir,
    dateRange,
    visibleColumns,
    setSort,
    setDateRange,
    toggleColumn,
  } = useBranchViewState();
  const sortedRows = useMemo(
    () => sortBranchRows(BRANCH_SAMPLE_ROWS, sortKey, sortDir),
    [sortKey, sortDir]
  );
  const [filters, setFilters] = useState<BranchFilters>(DEFAULT_BRANCH_FILTERS);
  const pagedRows = useMemo(
    () => filterBranchRows(sortedRows, filters).slice(0, BRANCH_PAGE_SIZE),
    [sortedRows, filters]
  );

  const handleSort = (column: string, direction: SortDirection) =>
    setSort(column as BranchSortKey, direction as BranchSortDir);

  return (
    <div className="flex flex-col gap-3 p-3">
      <BranchesListToolbarV2
        dateRange={dateRange}
        filters={filters}
        onDateRangeChange={setDateRange}
        onFiltersChange={setFilters}
        onToggleColumn={toggleColumn}
        rows={BRANCH_SAMPLE_ROWS}
        visibleColumns={visibleColumns}
      />
      <main className="h-[400px] overflow-auto">
        <BranchesTable
          items={pagedRows}
          onSort={handleSort}
          sortBy={sortKey}
          sortDir={sortDir}
          visibleColumns={visibleColumns}
        />
      </main>
    </div>
  );
}
