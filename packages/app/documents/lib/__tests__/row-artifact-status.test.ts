import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github";
import { ProjectStatus } from "@repo/api/src/types/project";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import { buildDocumentGridGroups } from "@repo/app/documents/lib/documents-grid-groups";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  rowArtifactStatus,
  rowArtifactStatusEvidence,
  STORED_SESSION_STATUS_ROW_OPTIONS,
} from "@repo/app/documents/lib/row-artifact-status";
import {
  buildFlatItems,
  DEFAULT_TABLE_VIEW_ORDERING,
  rootFirstTableViewOrdering,
} from "@repo/app/documents/lib/table-view-pipeline";
import { describe, expect, it } from "vitest";
import {
  branchRow,
  documentRow,
  issueRow,
  projectRow,
  sessionRow,
} from "./root-first-fixtures";

const ROOT_FIRST = rootFirstTableViewOrdering(
  STORED_SESSION_STATUS_ROW_OPTIONS
);

const MIXED_ROWS: DocumentRowItem[] = [
  issueRow("issue-todo", IssueStatus.Todo),
  projectRow("project-not-started", ProjectStatus.NotStarted),
  documentRow("doc-draft", DocumentStatus.Draft),
  sessionRow("session-active", "ACTIVE"),
  branchRow("branch-merged", GitHubPRState.Merged),
  documentRow("doc-garbage", "GARBAGE"),
];

describe("rowArtifactStatus — every row kind folds to its own root", () => {
  it("classifies each row of the mixed table", () => {
    expect(MIXED_ROWS.map((row) => rowArtifactStatus(row).root)).toEqual([
      ARTIFACT_STATUS_ROOT.Todo,
      ARTIFACT_STATUS_ROOT.Todo,
      ARTIFACT_STATUS_ROOT.InProgress,
      ARTIFACT_STATUS_ROOT.InProgress,
      ARTIFACT_STATUS_ROOT.Done,
      DISPLAYED_ARTIFACT_STATUS.Unknown,
    ]);
  });

  it("folds a raw PR-state branch row through the recognizer before the BranchStatus table", () => {
    expect(rowArtifactStatus(branchRow("b", GitHubPRState.Merged)).root).toBe(
      ARTIFACT_STATUS_ROOT.Done
    );
    expect(rowArtifactStatus(branchRow("b", GitHubPRState.Open)).root).toBe(
      ARTIFACT_STATUS_ROOT.InReview
    );
    expect(rowArtifactStatus(branchRow("b", "WEIRD")).root).toBe(
      DISPLAYED_ARTIFACT_STATUS.Unknown
    );
  });

  it("folds the server-projected review and blocked branch statuses (ISS-13971 ruling)", () => {
    expect(rowArtifactStatus(branchRow("b", BranchStatus.Review))).toEqual({
      detail: ARTIFACT_STATUS_DETAIL.BranchReview,
      root: ARTIFACT_STATUS_ROOT.InReview,
    });
    expect(rowArtifactStatus(branchRow("b", BranchStatus.Blocked))).toEqual({
      detail: ARTIFACT_STATUS_DETAIL.BranchChangesRequested,
      root: ARTIFACT_STATUS_ROOT.InReview,
    });
  });

  it("folds a branch row by the tree's canonical branchStatus, not the raw OPEN column (ISS-14584)", () => {
    const row = branchRow("b", GitHubPRState.Open);
    const draftRow: DocumentRowItem =
      row.kind === "branch"
        ? { ...row, data: { ...row.data, branchStatus: BranchStatus.Draft } }
        : row;
    expect(rowArtifactStatus(draftRow)).toEqual({
      detail: ARTIFACT_STATUS_DETAIL.BranchDraft,
      root: ARTIFACT_STATUS_ROOT.InProgress,
    });
    expect(rowArtifactStatusEvidence(draftRow)).toBe(BranchStatus.Draft);
  });

  it("folds a session row through the same normalization the row renders with", () => {
    expect(rowArtifactStatus(sessionRow("s", "ACTIVE")).root).toBe(
      ARTIFACT_STATUS_ROOT.InProgress
    );
  });

  it("uses retained Document evidence for champion grouping and ordering", () => {
    const fallbackRow = documentRow(
      "doc-with-future-status",
      DocumentStatus.Draft
    );
    if (fallbackRow.kind !== "document") {
      throw new Error("documentRow returned a non-document fixture");
    }
    const skewedRow: DocumentRowItem = {
      ...fallbackRow,
      data: {
        ...fallbackRow.data,
        rawStatus: "FUTURE_DOCUMENT_STATUS",
      },
    };
    const rows = [
      skewedRow,
      documentRow("doc-executed", DocumentStatus.Executed),
    ];

    expect(rowArtifactStatus(skewedRow).root).toBe(
      DISPLAYED_ARTIFACT_STATUS.Unknown
    );
    expect(sortedIds(rows, "asc", ROOT_FIRST)).toEqual([
      "doc-executed",
      "doc-with-future-status",
    ]);
    expect(
      buildDocumentGridGroups({
        groupBy: GroupByMode.Status,
        isGroupedView: false,
        groups: [],
        flatItems: rows,
        groupOptions: ROOT_FIRST.groupOptions,
      }).map((section) => section.descriptor.key)
    ).toEqual([DocumentStatus.Executed, "FUTURE_DOCUMENT_STATUS"]);
  });
});

describe.each([
  ["ON", ROOT_FIRST],
  ["OFF", DEFAULT_TABLE_VIEW_ORDERING],
])("Status column order with the root-first ordering %s", (_flag, ordering) => {
  it("sorts by visible label A to Z ascending, unknown last", () => {
    expect(sortedIds(MIXED_ROWS, "asc", ordering)).toEqual([
      "branch-merged",
      "doc-draft",
      "session-active",
      "issue-todo",
      "project-not-started",
      "doc-garbage",
    ]);
  });

  it("sorts Z to A descending and STILL leaves unknown last", () => {
    expect(sortedIds(MIXED_ROWS, "desc", ordering)).toEqual([
      "issue-todo",
      "project-not-started",
      "session-active",
      "doc-draft",
      "branch-merged",
      "doc-garbage",
    ]);
  });

  it("orders detail labels inside one root label", () => {
    const band = [
      branchRow("branch-merged", GitHubPRState.Merged),
      documentRow("doc-executed", DocumentStatus.Executed),
    ];
    expect(sortedIds(band, "asc", ordering)).toEqual([
      "doc-executed",
      "branch-merged",
    ]);
    expect(sortedIds(band, "desc", ordering)).toEqual([
      "branch-merged",
      "doc-executed",
    ]);
  });
});

describe.each([
  ["ON", ROOT_FIRST],
  ["OFF", DEFAULT_TABLE_VIEW_ORDERING],
])(
  "projected branch statuses with the root-first ordering %s",
  (_flag, ordering) => {
    const rows = [
      branchRow("branch-review", BranchStatus.Review),
      branchRow("branch-blocked", BranchStatus.Blocked),
      branchRow("branch-open", GitHubPRState.Open),
      documentRow("doc-draft", DocumentStatus.Draft),
    ];

    it("sorts review and blocked branches by label in both directions", () => {
      expect(sortedIds(rows, "asc", ordering)).toEqual([
        "doc-draft",
        "branch-blocked",
        "branch-open",
        "branch-review",
      ]);
      expect(sortedIds(rows, "desc", ordering)).toEqual([
        "branch-review",
        "branch-open",
        "branch-blocked",
        "doc-draft",
      ]);
    });
  }
);

describe("what the ordering must NOT change", () => {
  it("renders the same rows either way — only their order moves", () => {
    expect([...sortedIds(MIXED_ROWS, "asc", ROOT_FIRST)].sort()).toEqual(
      [...sortedIds(MIXED_ROWS, "asc", DEFAULT_TABLE_VIEW_ORDERING)].sort()
    );
  });

  it("changes the Session header to the display status the champion renders and keys the Branch section on its canonical status", () => {
    const off = sectionLabels(DEFAULT_TABLE_VIEW_ORDERING);
    const on = sectionLabels(ROOT_FIRST);
    expect([...off].sort()).toEqual([
      "ACTIVE=ACTIVE",
      "DRAFT=Draft",
      "GARBAGE=GARBAGE",
      "MERGED=MERGED",
      "NOT_STARTED=NOT_STARTED",
      "TODO=Todo",
    ]);
    expect([...on].sort()).toEqual([
      "DRAFT=Draft",
      "GARBAGE=GARBAGE",
      "NOT_STARTED=NOT_STARTED",
      "TODO=Todo",
      "active=active",
      "merged=merged",
    ]);
  });
});

function sortedIds(
  rows: DocumentRowItem[],
  direction: "asc" | "desc",
  ordering: typeof DEFAULT_TABLE_VIEW_ORDERING
): string[] {
  return buildFlatItems(
    rows,
    undefined,
    SortKey.Status,
    direction,
    ordering
  ).map((item) => item.data.id);
}

function sectionLabels(ordering: typeof DEFAULT_TABLE_VIEW_ORDERING): string[] {
  return buildDocumentGridGroups({
    groupBy: GroupByMode.Status,
    isGroupedView: false,
    groups: [],
    flatItems: MIXED_ROWS,
    groupOptions: ordering.groupOptions,
  }).map((section) => `${section.descriptor.key}=${section.descriptor.label}`);
}
