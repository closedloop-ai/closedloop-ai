import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import type { BasicUser } from "@repo/api/src/types/user";
import { DocumentsStaleRefreshNotice } from "@repo/app/documents/components/documents-stale-refresh-notice";
import {
  type DocumentRowItem,
  getDocumentTableColumnCount,
} from "@repo/app/documents/components/table/document-row";
import { documentRowMenuContent } from "@repo/app/documents/components/table/document-row-actions";
import { DocumentTableSkeleton } from "@repo/app/documents/components/table/document-table-skeleton";
import { DocumentTableToolbar } from "@repo/app/documents/components/table/document-table-toolbar";
import { DocumentsUngroupedTreeBody } from "@repo/app/documents/components/table/documents-ungrouped-tree-body";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import { DocumentTableHeader } from "@repo/app/documents/components/table/table-header";
import { artifactFavoriteKeys } from "@repo/app/documents/hooks/artifact-favorite-keys";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { documentTreeRoots } from "@repo/app/documents/lib/documents-grid-groups";
import {
  DocumentsIndexState,
  resolveDocumentsIndexState,
} from "@repo/app/documents/lib/documents-index-state";
import {
  buildParentMap,
  buildSortedGroups,
} from "@repo/app/documents/lib/table-view-pipeline";
import { ArtifactListEmptyState } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-state";
import {
  DocumentColumn,
  useColumnVisibility,
} from "@repo/app/shared/hooks/use-column-visibility";
import { PRIMARY_NAV_DESTINATIONS } from "@repo/app/shared/lib/primary-nav-destinations";
import { NAME_SORT_OPTIONS } from "@repo/app/shared/lib/sort-comparators";
import type { SortDirection } from "@repo/app/shared/lib/table-utils";
import { useRowContextMenu } from "@repo/design-system/components/ui/row-context-menu";
import { ariaTableProps } from "@repo/design-system/lib/grid-table-aria";
import type { Meta, StoryObj } from "@storybook/react";
import { useMemo, useState } from "react";
import { fn } from "storybook/test";
import { AppScreenShell, ORG_SLUG } from "./app-shell";

const NAV_PATHS = PRIMARY_NAV_DESTINATIONS.map(
  (destination) => destination.path
);

const DOCUMENTS_INDEX_COLUMNS: DocumentColumn[] = [
  DocumentColumn.Assignee,
  DocumentColumn.Updated,
];

const ROWS_NOW_MS = Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;

function fixtureUser(
  id: string,
  firstName: string,
  lastName: string,
  email: string
): BasicUser {
  return { id, firstName, lastName, email, avatarUrl: null };
}

const OTTILIE = fixtureUser(
  "user-ottilie",
  "Ottilie",
  "Eye",
  "ottilie@closedloop.ai"
);
const PASCOE = fixtureUser(
  "user-pascoe",
  "Pascoe",
  "Birchall",
  "pascoe@closedloop.ai"
);
const MARISOL = fixtureUser(
  "user-marisol",
  "Marisol",
  "Ashgrove",
  "marisol@closedloop.ai"
);

function documentRow({
  id,
  slug,
  title,
  status,
  assignee,
  updatedDaysAgo,
  sortOrder,
}: {
  id: string;
  slug: string;
  title: string;
  status: DocumentStatus;
  assignee: BasicUser | null;
  updatedDaysAgo: number;
  sortOrder: number;
}): DocumentRowData {
  return {
    id,
    slug,
    title,
    type: DocumentType.Doc,
    status,
    priority: null,
    assigneeId: assignee?.id ?? null,
    assignee,
    createdAt: new Date(ROWS_NOW_MS - (updatedDaysAgo + 45) * DAY_MS),
    updatedAt: new Date(ROWS_NOW_MS - updatedDaysAgo * DAY_MS),
    projectId: null,
    sortOrder,
    tags: [],
    project: null,
  };
}

const DOCUMENTS_ROWS: DocumentRowData[] = [
  documentRow({
    id: "doc-1",
    slug: "storybook-surfaces-taxonomy",
    title: "Storybook Surfaces Taxonomy Notes",
    status: DocumentStatus.InReview,
    assignee: OTTILIE,
    updatedDaysAgo: 0,
    sortOrder: 1,
  }),
  documentRow({
    id: "doc-2",
    slug: "design-review-checklist",
    title: "Design Review Checklist",
    status: DocumentStatus.Approved,
    assignee: OTTILIE,
    updatedDaysAgo: 2,
    sortOrder: 2,
  }),
  documentRow({
    id: "doc-3",
    slug: "onboarding-runbook",
    title: "New Engineer Onboarding Runbook",
    status: DocumentStatus.Draft,
    assignee: PASCOE,
    updatedDaysAgo: 3,
    sortOrder: 3,
  }),
  documentRow({
    id: "doc-4",
    slug: "incident-postmortem-template",
    title: "Incident Postmortem Template",
    status: DocumentStatus.Approved,
    assignee: MARISOL,
    updatedDaysAgo: 6,
    sortOrder: 4,
  }),
  documentRow({
    id: "doc-5",
    slug: "q3-design-system-retro",
    title: "Q3 Design System Retro",
    status: DocumentStatus.Obsolete,
    assignee: null,
    updatedDaysAgo: 40,
    sortOrder: 5,
  }),
];

type EmptyStateVariant =
  | typeof DocumentsIndexState.FirstUseEmpty
  | typeof DocumentsIndexState.NoResults
  | typeof DocumentsIndexState.BlockingError
  | typeof DocumentsIndexState.StaleNoResults;

function isEmptyStateVariant(
  state: DocumentsIndexState
): state is EmptyStateVariant {
  return (
    state === DocumentsIndexState.FirstUseEmpty ||
    state === DocumentsIndexState.NoResults ||
    state === DocumentsIndexState.BlockingError ||
    state === DocumentsIndexState.StaleNoResults
  );
}

type DocumentsListingBodyProps = {
  documents: DocumentRowData[];
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
};

function DocumentsListingBody({
  documents,
  isLoading,
  isFetching,
  isError,
}: DocumentsListingBodyProps) {
  const { visibility, toggleColumn } = useColumnVisibility({
    columns: DOCUMENTS_INDEX_COLUMNS,
    defaults: {},
    orderStorageKey: null,
    storageKey: null,
  });
  const [sortBy, setSortBy] = useState<SortKey | null>(SortKey.StackRank);
  const [sortDir, setSortDir] = useState<SortDirection>("asc");

  const state = resolveDocumentsIndexState({
    hasSearch: false,
    isError,
    isFetching,
    isLoading,
    matchCount: documents.length,
    rowCount: documents.length,
  });

  const { groups } = useMemo(
    () =>
      buildSortedGroups({
        documents,
        sortBy,
        sortDir,
        treeData: null,
      }),
    [documents, sortBy, sortDir]
  );

  const parentMap = useMemo(() => buildParentMap(null, ORG_SLUG), []);
  const ariaColumnCount = getDocumentTableColumnCount(
    DOCUMENTS_INDEX_COLUMNS.length
  );
  const rowMenu = useRowContextMenu<DocumentRowItem>((item) =>
    documentRowMenuContent(item, {
      onDelete: fn(),
      onMove: fn(),
      showRankActions: false,
    })
  );

  return (
    <>
      <div className="border-b">
        <DocumentTableToolbar
          tableViewMenuProps={{
            columns: DOCUMENTS_INDEX_COLUMNS,
            onToggle: toggleColumn,
            visibility,
          }}
        />
      </div>

      {state === DocumentsIndexState.Loading ? (
        <DocumentTableSkeleton
          label="Loading documents…"
          visibleColumns={DOCUMENTS_INDEX_COLUMNS}
        />
      ) : null}

      {isEmptyStateVariant(state) ? (
        <ArtifactListEmptyState onRetry={fn()} state={state} />
      ) : null}

      {state === DocumentsIndexState.Populated ||
      state === DocumentsIndexState.StaleAfterFailedRefresh ? (
        <div className="flex-1 overflow-auto">
          {state === DocumentsIndexState.StaleAfterFailedRefresh ? (
            <DocumentsStaleRefreshNotice onRetry={fn()} />
          ) : null}
          <div {...ariaTableProps(true, ariaColumnCount)}>
            <DocumentTableHeader
              insideAriaTable
              nameSortOptions={NAME_SORT_OPTIONS}
              onClearSort={() => setSortBy(null)}
              onSort={(column, direction) => {
                setSortBy(column as SortKey);
                setSortDir(direction);
              }}
              sortBy={sortBy}
              sortDir={sortDir}
              visibleColumns={DOCUMENTS_INDEX_COLUMNS}
            />
            <DocumentsUngroupedTreeBody
              contextMenu={rowMenu}
              insideAriaTable
              isExpanded={() => false}
              items={documentTreeRoots(groups)}
              parentMap={parentMap}
              toggleRow={() => undefined}
              visibleColumns={DOCUMENTS_INDEX_COLUMNS}
            />
          </div>
          {rowMenu.menu}
        </div>
      ) : null}
    </>
  );
}

type DocumentsListingScreenProps = {
  activePath?: string;

  rowCount?: number;

  isLoading?: boolean;

  isFetching?: boolean;

  isError?: boolean;
};

const DocumentsListingScreen = ({
  activePath = "/documents",
  isError = false,
  isFetching = false,
  isLoading = false,
  rowCount = DOCUMENTS_ROWS.length,
}: DocumentsListingScreenProps) => (
  <AppScreenShell activePath={activePath} breadcrumbs={["Documents"]}>
    <DocumentsListingBody
      documents={DOCUMENTS_ROWS.slice(0, rowCount)}
      isError={isError}
      isFetching={isFetching}
      isLoading={isLoading}
      key={`${isLoading}:${isFetching}:${isError}:${rowCount}`}
    />
  </AppScreenShell>
);

const meta = {
  title: "Surfaces v1.0/Documents/Listing",
  component: DocumentsListingScreen,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    activePath: {
      options: NAV_PATHS,
      control: { type: "select" },
      description: "Which sidebar destination renders as current.",
      table: { category: "Shell" },
    },
    rowCount: {
      control: { type: "number", max: DOCUMENTS_ROWS.length, min: 0, step: 1 },
      description:
        "Rows the table renders, up to the shared fixture's five documents.",
      table: { category: "Content" },
    },
    isLoading: {
      control: "boolean",
      description: "No settled read yet — renders the real loading skeleton.",
      table: { category: "State" },
    },
    isFetching: {
      control: "boolean",
      description: "A background refetch is in flight.",
      table: { category: "State" },
    },
    isError: {
      control: "boolean",
      description: "The most recent read failed.",
      table: { category: "State" },
    },
  },
  args: {
    activePath: "/documents",
    isError: false,
    isFetching: false,
    isLoading: false,
    rowCount: DOCUMENTS_ROWS.length,
  },
  parameters: {
    layout: "fullscreen",

    docs: { story: { inline: false, iframeHeight: 900 } },
    appCore: {
      queryData: [[artifactFavoriteKeys.list(), []]],
    },
  },
} satisfies Meta<typeof DocumentsListingScreen>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Loading: Story = {
  args: { isLoading: true, rowCount: 0 },
};

export const BlockingError: Story = {
  name: "Error",
  args: { isError: true, rowCount: 0 },
};

export const Empty: Story = {
  args: { rowCount: 0 },
};

export const StaleAfterFailedRefresh: Story = {
  name: "Stale after failed refresh",
  args: { isError: true },
};
