// @vitest-environment jsdom

import type { ArtifactLinkedBranch } from "@repo/api/src/types/artifact-linked-branches";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { ArtifactList } from "@repo/app/artifacts/components/artifact-list";
import { ISSUE_DEPENDENCIES_COLUMN_ID } from "@repo/app/artifacts/lib/artifact-dependency-counts";
import { ISSUE_BRANCH_COLUMN_ID } from "@repo/app/artifacts/lib/artifact-linked-branches";
import {
  LINKED_WORK_BRANCH_STATE_LABELS,
  LinkedWorkBranchState,
} from "@repo/app/issues/components/linked-work/linked-work-card";
import { ISSUES_V2_LIST_CONFIG } from "@repo/app/issues/lib/issues-v2-list-config";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
  controller: undefined as ArtifactListShellController | undefined,
  host: undefined as ArtifactListHostRendering | undefined,
  branchReads: [] as { ids: readonly string[]; enabled: boolean }[],
  branches: new Map<string, readonly ArtifactLinkedBranch[]>(),
  fetching: false,
  settledIds: new Set<string>(),
}));
vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock("@repo/app/artifacts/hooks/use-artifact-linked-branches", () => ({
  useArtifactLinkedBranches: (ids: readonly string[], enabled: boolean) => {
    captured.branchReads.push({ ids, enabled });
    return {
      data: enabled ? captured.branches : undefined,
      isFetching: enabled && captured.fetching,
      hasSettledRead: (id: string) => captured.settledIds.has(id),
    };
  },
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ data: undefined, isFetching: false }),
}));
vi.mock("@repo/app/documents/hooks/use-related-sessions", () => ({
  useRelatedSessionsPage: () => ({ data: undefined, isFetching: false }),
}));
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({
    data: [],
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useIsFavoriteArtifact: () => false,
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({
    data: { id: "user-1", firstName: "Ada", lastName: "Lovelace" },
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDocuments: () => ({
    data: [],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useUpdateDocument: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: () => null,
}));
vi.mock(
  "@repo/app/documents/components/documents-prototype-custom-fields",
  () => ({
    useDocumentsPrototypeCustomFields: () => ({
      columns: [],
      fields: [],
      renderCell: () => undefined,
      renderDialog: () => null,
    }),
    documentCustomFieldCreationValues: () => ({}),
  })
);
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: () => ({
    sortBy: null,
    sortDir: "asc",
    setSort: vi.fn(),
    clearSort: vi.fn(),
  }),
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));
vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells",
  () => ({
    GenericArtifactListView: (props: {
      controller: ArtifactListShellController;
      host: ArtifactListHostRendering;
    }) => {
      captured.controller = props.controller;
      captured.host = props.host;
      return null;
    },
  })
);

const STORAGE_KEY = "issues-v2-order-test";
const V2_DEFAULT_ORDER = [
  "owner",
  "collaborators",
  "status",
  ISSUE_BRANCH_COLUMN_ID,
  "relatedSessions",
  "comments",
  "updated",
  "tags",
  "priority",
  ISSUE_DEPENDENCIES_COLUMN_ID,
];
const V1_DEFAULT_ORDER = [
  "owner",
  "collaborators",
  "status",
  "relatedSessions",
  "comments",
  "updated",
  "currentVersion",
  "tags",
  "priority",
];
const ISSUE_1 = "issue-1";
const ISSUE_2 = "issue-2";
const BRANCH_1 = "branch-1";
const BRANCH_2 = "branch-2";

function issue(id: string) {
  return createMockDocument({
    id,
    type: DocumentType.Feature,
    slug: id.toUpperCase(),
    status: IssueStatus.Backlog,
  });
}

function mount(v2: boolean, storageKey: string | null = null) {
  const { unmount } = render(
    <ArtifactList
      additionalColumns={
        v2 ? ISSUES_V2_LIST_CONFIG.additionalColumns : undefined
      }
      artifactKind={ArtifactKind.Issue}
      defaultVisibleColumnIds={
        v2 ? ISSUES_V2_LIST_CONFIG.defaultVisibleColumnIds : undefined
      }
      documents={[issue(ISSUE_1), issue(ISSUE_2)]}
      editHandlers={{}}
      isError={false}
      isFetching={false}
      isLoading={false}
      refetch={vi.fn()}
      searchParams={{}}
      setScrollContainer={vi.fn()}
      sortPersistenceKey={null}
      storageKey={storageKey}
    />,
    { wrapper: AppCoreStoryProviders }
  );
  const controller = captured.controller;
  const host = captured.host;
  if (!(controller && host?.renderCell)) {
    throw new Error("GenericArtifactListView was not rendered");
  }
  const renderCell = host.renderCell;
  const cell = (index: number): ReactNode => {
    const artifact = controller.artifacts[index];
    if (!artifact) {
      throw new Error(`No row ${index}`);
    }
    return renderCell(ISSUE_BRANCH_COLUMN_ID, artifact);
  };
  return { controller, cell, unmount };
}

beforeEach(() => {
  captured.controller = undefined;
  captured.host = undefined;
  captured.branchReads = [];
  captured.branches = new Map();
  captured.fetching = false;
  captured.settledIds = new Set();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("Issues v2 Branch column (ISS-13604)", () => {
  it("shows the column and reads the loaded rows' branches", () => {
    const { controller } = mount(true);

    expect(
      controller.configuredColumns.some(
        (column) => column.id === ISSUE_BRANCH_COLUMN_ID
      )
    ).toBe(true);
    expect(controller.visibleColumnIds.has(ISSUE_BRANCH_COLUMN_ID)).toBe(true);
    expect(captured.branchReads.at(-1)).toEqual({
      ids: [ISSUE_1, ISSUE_2],
      enabled: true,
    });
  });

  it.each([
    [null, LinkedWorkBranchState.InProgress],
    [{ number: 1, state: GitHubPRState.Open }, LinkedWorkBranchState.InReview],
    [{ number: 1, state: GitHubPRState.Merged }, LinkedWorkBranchState.Merged],
    [
      { number: 1, state: GitHubPRState.Closed },
      LinkedWorkBranchState.ClosedWithoutMerge,
    ],
    [{ number: 1, state: null }, LinkedWorkBranchState.Unconfirmed],
  ] as const)(
    "renders a branch whose pull request is %o as %s",
    (pullRequest, state) => {
      captured.branches = new Map([[ISSUE_1, [branch(BRANCH_1, pullRequest)]]]);
      const { cell } = mount(true);

      render(<div data-testid="row-1">{cell(0)}</div>);

      expect(screen.getByTestId("row-1")).toHaveTextContent(
        LINKED_WORK_BRANCH_STATE_LABELS[state]
      );
    }
  );

  it("renders the first of several branches and counts the rest", () => {
    captured.branches = new Map([
      [
        ISSUE_1,
        [
          branch(BRANCH_1, { number: 1, state: GitHubPRState.Open }),
          branch(BRANCH_2, { number: 2, state: GitHubPRState.Merged }),
        ],
      ],
    ]);
    const { cell } = mount(true);

    render(<div data-testid="row-1">{cell(0)}</div>);

    const row = screen.getByTestId("row-1");
    expect(row).toHaveTextContent(
      LINKED_WORK_BRANCH_STATE_LABELS[LinkedWorkBranchState.InReview]
    );
    expect(row).toHaveTextContent("+1");
    expect(row).toHaveTextContent(
      LINKED_WORK_BRANCH_STATE_LABELS[LinkedWorkBranchState.Merged]
    );
  });

  it("renders the empty value, not Unavailable, for an issue with no branch", () => {
    captured.branches = new Map([[ISSUE_1, []]]);
    const { cell } = mount(true);

    render(<div data-testid="row-1">{cell(0)}</div>);

    expect(screen.queryByTitle("Unavailable")).not.toBeInTheDocument();
    for (const label of Object.values(LINKED_WORK_BRANCH_STATE_LABELS)) {
      expect(screen.getByTestId("row-1")).not.toHaveTextContent(label);
    }
  });

  it("renders the shared Unavailable value, never a state, for a row the read has no entry for", () => {
    captured.branches = new Map([[ISSUE_1, []]]);
    const { cell } = mount(true);

    render(<div data-testid="row-2">{cell(1)}</div>);

    expect(screen.getByTitle("Unavailable")).toBeInTheDocument();
    for (const label of Object.values(LINKED_WORK_BRANCH_STATE_LABELS)) {
      expect(screen.getByTestId("row-2")).not.toHaveTextContent(label);
    }
  });

  it("renders no state while the row's branches are still loading", () => {
    captured.fetching = true;
    const { cell } = mount(true);

    render(<div data-testid="row-1">{cell(0)}</div>);

    expect(screen.getByTestId("row-1").textContent).toBe("");
    expect(screen.queryByTitle("Unavailable")).not.toBeInTheDocument();
  });

  it("keeps a row the settled read left out Unavailable, not loading, while a later read runs", () => {
    captured.branches = new Map([[ISSUE_1, []]]);
    captured.settledIds = new Set([ISSUE_1, ISSUE_2]);
    captured.fetching = true;
    const { cell } = mount(true);

    render(<div data-testid="row-2">{cell(1)}</div>);

    expect(screen.getByTitle("Unavailable")).toBeInTheDocument();
  });

  it("puts Branch right after Status, as the Issues list design does (operator ruling, 2026-11-09)", () => {
    const { controller } = mount(true);

    expect(controller.columnLayout.columnOrder).toEqual(V2_DEFAULT_ORDER);
  });

  it("keeps a stored column order, wherever it put Branch", () => {
    const first = mount(true, STORAGE_KEY);
    const storedOrder = [
      ISSUE_BRANCH_COLUMN_ID,
      ...first.controller.columnOrder.filter(
        (id) => id !== ISSUE_BRANCH_COLUMN_ID
      ),
    ];
    act(() => {
      first.controller.setColumnOrder(storedOrder);
    });
    first.unmount();

    const { controller } = mount(true, STORAGE_KEY);

    expect(controller.columnOrder).toEqual(storedOrder);
    expect(controller.columnLayout.columnOrder[0]).toBe(ISSUE_BRANCH_COLUMN_ID);
  });

  it("leaves the flag-off list's default order unchanged", () => {
    const { controller } = mount(false);

    expect(controller.columnLayout.columnOrder).toEqual(V1_DEFAULT_ORDER);
  });

  it("leaves the flag-off list without the column and without the read", () => {
    const { controller } = mount(false);

    expect(
      controller.configuredColumns.some(
        (column) => column.id === ISSUE_BRANCH_COLUMN_ID
      )
    ).toBe(false);
    expect(controller.visibleColumnIds.has(ISSUE_BRANCH_COLUMN_ID)).toBe(false);
    expect(captured.branchReads.every((read) => !read.enabled)).toBe(true);
  });

  it("reads no branches on the flag-off list even when a stored view names the column", () => {
    const { controller } = mount(false);

    act(() => {
      controller.setVisibleColumnIds(
        new Set([...controller.visibleColumnIds, ISSUE_BRANCH_COLUMN_ID])
      );
    });

    expect(
      captured.controller?.visibleColumnIds.has(ISSUE_BRANCH_COLUMN_ID)
    ).toBe(true);
    expect(captured.branchReads.every((read) => !read.enabled)).toBe(true);
  });
});

function branch(
  branchArtifactId: string,
  pullRequest: ArtifactLinkedBranch["pullRequest"]
): ArtifactLinkedBranch {
  return { branchArtifactId, pullRequest };
}
