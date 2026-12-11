import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactSectionOrdering } from "@repo/api/src/types/artifact-group-by-mode";
import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import { ARTIFACT_STATUS_DETAIL_LABELS } from "@repo/api/src/types/artifact-status-display";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentStatus } from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import {
  ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY,
  ARTIFACT_TABLE_DISPLAYED_SESSION_STATUS_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import {
  makeArtifact,
  makeRawArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  useProjectTree: vi.fn(),
  useFeatureFlagEnabled: vi.fn(),
  useFeatureFlagEnabledOptional: vi.fn(),
  useFeatureFlagGateOptional: vi.fn(),
  useSortParams: vi.fn(),
  useGroupExpansion: vi.fn(),
  useMergeDocuments: vi.fn(),
  useStackRanking: vi.fn(),
  useContextGroupExpansion: vi.fn(),
}));

vi.mock("@repo/app/projects/hooks/use-project-tree", () => ({
  useProjectTree: mocks.useProjectTree,
  useProjectTreeExpansionBatch: vi.fn(() => []),
}));
vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (orig) => ({
    ...(await orig<Record<string, unknown>>()),
    useFeatureFlagEnabled: mocks.useFeatureFlagEnabled,
    useFeatureFlagEnabledOptional: mocks.useFeatureFlagEnabledOptional,
    useFeatureFlagGateOptional: mocks.useFeatureFlagGateOptional,
  })
);
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: mocks.useSortParams,
}));
vi.mock("@repo/app/shared/hooks/use-group-expansion", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useGroupExpansion: mocks.useGroupExpansion,
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useMergeDocuments: mocks.useMergeDocuments,
}));
vi.mock("@repo/app/documents/hooks/use-stack-ranking", () => ({
  useStackRanking: mocks.useStackRanking,
}));
vi.mock("@repo/app/documents/hooks/use-context-group-expansion", () => ({
  useContextGroupExpansion: mocks.useContextGroupExpansion,
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/acme${path}`,
}));
vi.mock(
  "@repo/app/documents/components/table/document-row",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/documents/components/table/document-row")
      >();
    return {
      ...actual,
      DocumentRow: ({ item }: { item: { data: { id: string } } }) => (
        <div data-testid="document-row">{item.data.id}</div>
      ),
    };
  }
);

vi.mock("@repo/app/documents/components/favorite-button", () => ({
  FavoriteButton: () => null,
}));
vi.mock("@repo/app/documents/components/table/cells/name-cell", () => ({
  NameCell: ({ item }: { item: { data: { id: string } } }) => (
    <div data-testid="document-row">{item.data.id}</div>
  ),
}));

import { DocumentsView } from "@repo/app/documents/components/table/documents-view";

function statusRow(id: string, status: string): DocumentWithProject {
  return {
    ...makeArtifact({ id, title: id, slug: id }),
    status,
  } as DocumentWithProject;
}

const ROWS = [
  statusRow("row-garbage", "GARBAGE"),
  statusRow("row-executed", DocumentStatus.Executed),
  statusRow("row-draft", DocumentStatus.Draft),
];

const LABEL_DESC_ORDER = ["row-draft", "row-executed", "row-garbage"];

const SECTION_ROWS = [
  statusRow("row-obsolete", DocumentStatus.Obsolete),
  statusRow("row-executed", DocumentStatus.Executed),
];

function mergedBranchTree(): ProjectTreeResponse {
  return {
    nodes: [
      {
        root: makeRawArtifact(ArtifactType.Branch, {
          id: "branch-merged",
          name: "branch-merged",
          status: GitHubPRState.Merged,
        }),
        children: [],
      },
    ],
    externalParents: [],
  };
}

const BASE_PROPS = {
  filterText: "",
  visibleColumns: [DocumentColumn.Type],
  storageKey: "test",
  documents: ROWS,
};

function emptyTree(): ProjectTreeResponse {
  return { nodes: [], externalParents: [] };
}

function setFlags({ rootOrder }: { rootOrder: boolean }): void {
  mocks.useFeatureFlagGateOptional.mockImplementation((key: string) => {
    if (key === ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY) {
      return { enabled: rootOrder, isReady: true };
    }
    if (key === ARTIFACT_TABLE_DISPLAYED_SESSION_STATUS_FEATURE_FLAG_KEY) {
      return { enabled: false, isReady: true };
    }
    return { enabled: false, isReady: true };
  });
}

function renderedRowIds(): string[] {
  return screen
    .getAllByTestId("document-row")
    .map((node) => node.textContent ?? "");
}

describe("DocumentsView reads the root-order keys itself", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useProjectTree.mockReturnValue({ data: undefined, isLoading: false });
    mocks.useFeatureFlagEnabled.mockReturnValue(false);
    mocks.useFeatureFlagEnabledOptional.mockReturnValue(false);
    mocks.useSortParams.mockReturnValue({
      sortBy: SortKey.Status,
      sortDir: "desc",
      setSort: vi.fn(),
      clearSort: vi.fn(),
      clearPersistedSort: vi.fn(),
    });
    mocks.useGroupExpansion.mockReturnValue({
      isExpanded: () => true,
      toggleGroup: vi.fn(),
    });
    mocks.useMergeDocuments.mockReturnValue({ mutateAsync: vi.fn() });
    mocks.useStackRanking.mockReturnValue({
      rankInteractionMode: "disabled",
      isDndEnabled: false,
      rankItemIds: [],
      isRankableMenuItem: () => false,
      moveToTop: vi.fn(),
      moveToBottom: vi.fn(),
      handleDragEnd: vi.fn(),
    });
    mocks.useContextGroupExpansion.mockReturnValue({
      isTreeGroupExpanded: () => true,
      toggleTreeGroup: vi.fn(),
    });
    setFlags({ rootOrder: false });
  });

  it("orders a flat category tab by visible label while the key is OFF", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        filterCategory="documents"
        groupBy={GroupByMode.None}
        treeData={emptyTree()}
      />
    );
    expect(renderedRowIds()).toEqual(LABEL_DESC_ORDER);
  });

  it("orders a flat category tab by visible label once the key is ON", () => {
    setFlags({ rootOrder: true });
    render(
      <DocumentsView
        {...BASE_PROPS}
        filterCategory="documents"
        groupBy={GroupByMode.None}
        treeData={emptyTree()}
      />
    );
    expect(renderedRowIds()).toEqual(LABEL_DESC_ORDER);
  });

  it("orders by visible label when the server NAMED the vocabulary ordering", () => {
    setFlags({ rootOrder: true });
    render(
      <DocumentsView
        {...BASE_PROPS}
        filterCategory="documents"
        groupBy={GroupByMode.None}
        sectionOrdering={ArtifactSectionOrdering.Vocabulary}
        treeData={emptyTree()}
      />
    );
    expect(renderedRowIds()).toEqual(LABEL_DESC_ORDER);
  });

  it("orders the ungrouped 'all' tree by visible label once the key is ON", () => {
    setFlags({ rootOrder: true });
    render(
      <DocumentsView
        {...BASE_PROPS}
        filterCategory="all"
        groupBy={GroupByMode.None}
        treeData={emptyTree()}
      />
    );
    expect(renderedRowIds()).toEqual(LABEL_DESC_ORDER);
  });

  it("orders the ungrouped 'all' tree by visible label while the key is OFF", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        filterCategory="all"
        groupBy={GroupByMode.None}
        treeData={emptyTree()}
      />
    );
    expect(renderedRowIds()).toEqual(LABEL_DESC_ORDER);
  });

  it("orders the section HEADERS root-first once the key is ON", () => {
    setFlags({ rootOrder: true });
    render(
      <DocumentsView
        {...BASE_PROPS}
        documents={SECTION_ROWS}
        filterCategory="all"
        groupBy={GroupByMode.Status}
        treeData={mergedBranchTree()}
      />
    );
    expect(sectionLabels()).toEqual([
      EXECUTED_LABEL,
      MERGED_LABEL,
      SUPERSEDED_LABEL,
    ]);
  });

  it("orders the section headers by today's rank while the key is OFF", () => {
    render(
      <DocumentsView
        {...BASE_PROPS}
        documents={SECTION_ROWS}
        filterCategory="all"
        groupBy={GroupByMode.Status}
        treeData={mergedBranchTree()}
      />
    );
    expect(sectionLabels()).toEqual([
      EXECUTED_LABEL,
      SUPERSEDED_LABEL,
      MERGED_LABEL,
    ]);
  });
});

const EXECUTED_LABEL =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.DocumentExecuted];
const SUPERSEDED_LABEL =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.DocumentSuperseded];
const MERGED_LABEL =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.BranchMerged];
const SECTION_LABELS = [EXECUTED_LABEL, SUPERSEDED_LABEL, MERGED_LABEL];

function sectionLabels(): string[] {
  return screen
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-expanded") !== null)
    .flatMap((button) => {
      const text = button.textContent ?? "";
      const label = SECTION_LABELS.find((candidate) =>
        text.includes(candidate)
      );
      return label === undefined ? [] : [label];
    });
}
