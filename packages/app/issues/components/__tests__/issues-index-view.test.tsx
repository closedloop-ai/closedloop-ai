// @vitest-environment jsdom

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import { Priority } from "@repo/api/src/types/common";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import type { ArtifactListProps } from "@repo/app/artifacts/components/artifact-list";
import { artifactListPersistenceKey } from "@repo/app/artifacts/components/artifact-list-model";
import { ISSUE_DEPENDENCIES_COLUMN_ID } from "@repo/app/artifacts/lib/artifact-dependency-counts";
import { ISSUE_BRANCH_COLUMN_ID } from "@repo/app/artifacts/lib/artifact-linked-branches";
import type { IssueCreationDialogProps } from "@repo/app/issues/components/issue-creation/issue-creation-dialog";
import { GenericArtifactStatus } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { ARTIFACT_LIST_ISSUES_VIEW } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import {
  DEFAULT_TABLE_PAGE_SIZE,
  TABLE_PAGE_SIZE_OPTIONS,
} from "@repo/design-system/components/ui/table-page-size-select";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ISSUES_V2_LIST_CONFIG } from "../../lib/issues-v2-list-config";
import { IssuesIndexView } from "../issues-index-view";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  update: vi.fn(),
  captured: undefined as ArtifactListProps | undefined,
  composer: undefined as IssueCreationDialogProps | undefined,
  viewStateKey: vi.fn((key: string) => `org-1:${key}`),
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => {
    throw new Error(`unexpected flag read: ${key}`);
  },
  useFeatureFlagGate: (key: string) => {
    throw new Error(`unexpected flag read: ${key}`);
  },
  useFeatureFlagGateOptional: () => ({
    enabled: false,
    isReady: true,
    isResolved: true,
  }),
}));
vi.mock("../issue-creation/issue-creation-dialog", () => ({
  IssueCreationDialog: (props: IssueCreationDialogProps) => {
    mocks.composer = props;
    return <div>Issue composer</div>;
  },
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useUpdateDocument: () => ({ mutate: mocks.update }),
}));
vi.mock("../../hooks/use-issues-index-read", () => ({
  useIssuesIndexRead: mocks.read,
}));
vi.mock("@repo/app/documents/components/documents-index-pagination", () => ({
  DocumentsIndexPaginationFooter: () => <div data-testid="pager" />,
}));
vi.mock("@repo/app/documents/hooks/use-delete-row-item", () => ({
  useDeleteRowItem: () => vi.fn(),
}));
vi.mock("@repo/app/users/hooks/use-org-users-as-popover-users", () => ({
  useOrgUsersAsPopoverUsers: () => [],
}));
vi.mock("@repo/app/shared/hooks/use-view-state-key", () => ({
  useViewStateKey: mocks.viewStateKey,
}));
vi.mock("@repo/app/shared/hooks/use-view-state-persistence", () => ({
  useViewStatePersistence: () => ["", vi.fn()],
}));
vi.mock("@repo/app/artifacts/components/artifact-list", () => ({
  ArtifactList: (props: ArtifactListProps) => {
    mocks.captured = props;
    return props.creation;
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.captured = undefined;
  mocks.composer = undefined;
  mocks.read.mockReturnValue({
    documents: [
      createMockDocument({
        type: DocumentType.Feature,
        status: IssueStatus.Backlog,
      }),
    ],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
    isSummaryUnsettled: false,
    summaryParams: { types: [DocumentType.Feature] },
    pagination: PAGINATION,
    paged: undefined,
  });
});
describe("shared organization Issues index host", () => {
  it("AC-004 mounts the Documents parent as Issue over the server-paged org read", () => {
    render(<IssuesIndexView />);
    expect(mocks.read).toHaveBeenLastCalledWith({
      filterSurfaceOpen: false,
      keysetState: undefined,
      onKeysetStateChange: mocks.captured?.onKeysetStateChange,
      recencyDays: undefined,
      remembered: expect.objectContaining({
        isReady: true,
        value: expect.objectContaining({ pageSize: DEFAULT_TABLE_PAGE_SIZE }),
      }),
      scrollContainer: null,
      scrollRestoreKey: "org-1:issues-index-scroll",
      viewKey: `org-1:${ISSUES_V2_LIST_CONFIG.viewStateKey}`,
    });
    expect(mocks.captured).toMatchObject({
      artifactKind: ArtifactKind.Issue,
      collapsePinnedLead: { width: 100, scrollport: null },
      isSummaryUnsettled: false,
      searchParams: { types: [DocumentType.Feature] },
      storageKey: `org-1:${ISSUES_V2_LIST_CONFIG.viewStateKey}`,
    });
    render(<div>{mocks.captured?.pagination}</div>);
    expect(screen.getByTestId("pager")).toBeInTheDocument();
    act(() => mocks.captured?.onRecencyDaysChange?.(7));
    expect(mocks.read.mock.calls.at(-1)?.[0]).toMatchObject({
      recencyDays: 7,
    });
    expect(mocks.captured?.scrollRestoreKey).toBe("org-1:issues-index-scroll");
  });
  it("ISS-13707 R2 reads facets only while the list reports an open filter surface", () => {
    render(<IssuesIndexView />);
    expect(mocks.read.mock.calls.at(-1)?.[0]).toMatchObject({
      filterSurfaceOpen: false,
    });
    act(() => mocks.captured?.onFilterSurfaceOpenChange?.(true));
    expect(mocks.read.mock.calls.at(-1)?.[0]).toMatchObject({
      filterSurfaceOpen: true,
    });
  });
  it("ISS-13707 E1 tells the list while its server facets are pending", () => {
    mocks.read.mockReturnValue({ ...mocks.read(), facetsPending: true });
    render(<IssuesIndexView />);
    expect(mocks.captured?.facetsPending).toBe(true);
  });
  it("ISS-13707 D1 hands the list the offset page's server facets", () => {
    const facets = {
      [DocumentListField.Owner]: {
        availability: BranchListFacetAvailability.Complete,
        options: [],
      },
    };
    mocks.read.mockReturnValue({ ...mocks.read(), facets });
    render(<IssuesIndexView />);
    expect(mocks.captured?.facets).toBe(facets);
  });
  it("ISS-13707 AC-1 hands the list the keyset reader's paged source without a numbered pager", () => {
    const pagedSource = { rows: [], hasMore: true, loadMore: vi.fn() };
    mocks.read.mockReturnValue({
      ...mocks.read(),
      pagination: undefined,
      paged: { pagedSource, groupReader: undefined },
    });
    render(<IssuesIndexView />);
    expect(mocks.captured?.pagedSource).toBe(pagedSource);
    expect(mocks.captured?.pagination).toBeUndefined();
  });
  it("uses production inline writers and opens real issue creation", () => {
    render(<IssuesIndexView />);
    mocks.captured?.editHandlers.onUpdateStatus?.(
      "issue-1",
      IssueStatus.InProgress,
      ArtifactStatusEditSurface.InlineCell
    );
    mocks.captured?.editHandlers.onUpdatePriority?.("issue-1", Priority.High);
    mocks.captured?.editHandlers.onUpdateAssignee?.("issue-1", "user-2");
    expect(mocks.update).toHaveBeenCalledWith({
      id: "issue-1",
      status: IssueStatus.InProgress,
      surface: ArtifactStatusEditSurface.InlineCell,
    });
    expect(mocks.update).toHaveBeenCalledWith({
      id: "issue-1",
      priority: Priority.High,
      surface: ArtifactStatusEditSurface.InlineCell,
    });
    expect(mocks.update).toHaveBeenCalledWith({
      id: "issue-1",
      assigneeId: "user-2",
      surface: ArtifactStatusEditSurface.InlineCell,
    });
    fireEvent.click(screen.getByRole("button", { name: "Add issue" }));
    expect(screen.getByText("Issue composer")).toBeInTheDocument();
  });
  it("keeps creation on Issues (ISS-14372)", () => {
    render(<IssuesIndexView />);
    fireEvent.click(screen.getByRole("button", { name: "Add issue" }));
    expect(mocks.composer?.onSuccess).toBeUndefined();
  });
});

describe("Issues index creation", () => {
  it("opens the shared composer with no flag assignment", () => {
    render(<IssuesIndexView />);
    fireEvent.click(screen.getByRole("button", { name: "Add issue" }));
    expect(screen.getByText("Issue composer")).toBeInTheDocument();
    expect(mocks.composer).toMatchObject({
      initialDraft: { status: undefined },
      open: true,
    });
  });

  it("hands a board lane's status to the composer as its starting Status", () => {
    render(<IssuesIndexView />);
    act(() => mocks.captured?.onRequestCreate?.(GenericArtifactStatus.Todo));
    expect(mocks.composer?.initialDraft).toEqual({ status: IssueStatus.Todo });
  });
});

const PAGINATION = {
  page: 0,
  totalPages: 2,
  readout: null,
  disabled: false,
  onPageChange: () => undefined,
};

describe("Issues v2 list declaration (ISS-13436)", () => {
  it("opens on the Issues v2 columns under its own saved-view key with no flag assignment", () => {
    render(<IssuesIndexView />);
    expect(mocks.captured?.defaultVisibleColumnIds).toEqual(
      ISSUES_V2_LIST_CONFIG.defaultVisibleColumnIds
    );
    expect(mocks.captured?.defaultVisibleColumnIds).not.toContain(
      "currentVersion"
    );
    expect(mocks.captured?.storageKey).toBe(
      `org-1:${ISSUES_V2_LIST_CONFIG.viewStateKey}`
    );
    expect(mocks.captured?.rememberedViewKey).toBe(
      ISSUES_V2_LIST_CONFIG.viewStateKey
    );
  });

  it("never resolves the legacy issues-index saved-view key", () => {
    render(<IssuesIndexView />);
    expect(mocks.viewStateKey).toHaveBeenCalledWith(
      ISSUES_V2_LIST_CONFIG.viewStateKey
    );
    expect(mocks.viewStateKey).not.toHaveBeenCalledWith("issues-index");
  });

  it("declares and shows the Dependencies and Branch columns (ISS-13603, ISS-13604)", () => {
    render(<IssuesIndexView />);
    expect(
      mocks.captured?.additionalColumns?.map((column) => column.id)
    ).toEqual([ISSUE_DEPENDENCIES_COLUMN_ID, ISSUE_BRANCH_COLUMN_ID]);
    expect(mocks.captured?.defaultVisibleColumnIds).toEqual(
      expect.arrayContaining([
        ISSUE_DEPENDENCIES_COLUMN_ID,
        ISSUE_BRANCH_COLUMN_ID,
      ])
    );
  });

  it("passes the read's loading state through unchanged", () => {
    mocks.read.mockReturnValue({
      ...mocks.read(),
      isLoading: true,
      isSummaryUnsettled: true,
    });
    render(<IssuesIndexView />);
    expect(mocks.captured?.isLoading).toBe(true);
    expect(mocks.captured?.isSummaryUnsettled).toBe(true);
  });
});

describe("Issues rows per page on the remembered view", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("writes and reads the size through the list's own remembered record", () => {
    const { rerender } = render(<IssuesIndexView />);
    const first = mocks.read.mock.calls.at(-1)?.[0];
    expect(mocks.captured?.rememberedViewKey).toBe(
      ISSUES_V2_LIST_CONFIG.viewStateKey
    );

    act(() => first?.remembered.setPageSize(TABLE_PAGE_SIZE_OPTIONS[1]));
    rerender(<IssuesIndexView />);

    expect(mocks.read.mock.calls.at(-1)?.[0].remembered.value.pageSize).toBe(
      TABLE_PAGE_SIZE_OPTIONS[1]
    );
    expect(
      JSON.parse(
        localStorage.getItem(
          ownRecordKey(
            `${ARTIFACT_LIST_ISSUES_VIEW.keyPrefix}${ISSUES_V2_LIST_CONFIG.viewStateKey}`
          )
        ) ?? "{}"
      ).pageSize
    ).toBe(TABLE_PAGE_SIZE_OPTIONS[1]);
  });
});

describe("ISS-14571 Issues rows per page kept before the remembered view", () => {
  const LEGACY_PREFERENCE_KEY =
    artifactListPersistenceKey(`org-1:${ISSUES_V2_LIST_CONFIG.viewStateKey}`) ??
    "";
  const RECORD_KEY = ownRecordKey(
    `${ARTIFACT_LIST_ISSUES_VIEW.keyPrefix}${ISSUES_V2_LIST_CONFIG.viewStateKey}`
  );
  const SAVED_AT_LONG_AGO = Date.UTC(2026, 0, 1);

  function storeLegacy(suffix: string, data: unknown): string {
    const bytes = JSON.stringify({ data, savedAt: SAVED_AT_LONG_AGO });
    localStorage.setItem(`${LEGACY_PREFERENCE_KEY}${suffix}`, bytes);
    return bytes;
  }

  function readRemembered() {
    render(<IssuesIndexView />);
    return mocks.read.mock.calls.at(-1)?.[0].remembered.value;
  }

  beforeEach(() => {
    localStorage.clear();
  });

  it("reads at the size kept only under the legacy key", () => {
    storeLegacy(":page-size", TABLE_PAGE_SIZE_OPTIONS[2]);

    expect(readRemembered()?.pageSize).toBe(TABLE_PAGE_SIZE_OPTIONS[2]);
  });

  it("keeps the record's rows per page over the legacy one", () => {
    localStorage.setItem(
      RECORD_KEY,
      JSON.stringify({ pageSize: TABLE_PAGE_SIZE_OPTIONS[1] })
    );
    storeLegacy(":page-size", TABLE_PAGE_SIZE_OPTIONS[2]);
    storeLegacy(":hide-completed", true);

    const value = readRemembered();

    expect(value?.pageSize).toBe(TABLE_PAGE_SIZE_OPTIONS[1]);
    expect(value?.hideCompleted).toBe(true);
  });

  it("reads a malformed legacy size at the default and never writes it", () => {
    const legacy = storeLegacy(":page-size", 33);
    storeLegacy(":hide-completed", true);

    const value = readRemembered();

    expect(value?.pageSize).toBe(ARTIFACT_LIST_ISSUES_VIEW.defaults.pageSize);
    expect(value?.hideCompleted).toBe(true);
    expect(localStorage.getItem(RECORD_KEY)).toBeNull();
    expect(localStorage.getItem(`${LEGACY_PREFERENCE_KEY}:page-size`)).toBe(
      legacy
    );
  });
});
