import {
  BOARD_SORT_PARITY_CASES,
  BOARD_SORT_PARITY_EPOCH,
  BOARD_SORT_PARITY_ROWS,
  type BoardSortParityCase,
  type BoardSortParityRow,
} from "@repo/api/src/project-artifact-board-sort-parity.test-fixtures";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  ProjectArtifactBoardSort,
  ProjectArtifactBoardSortDirection,
} from "@repo/api/src/types/project-artifact-board-page";
import type {
  DetailedArtifact,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import type { SortKey } from "@repo/app/documents/components/table/sort-keys";
import { documentRowFromArtifact } from "@repo/app/documents/lib/artifact-row-adapter";
import {
  buildSortedGroups,
  DEFAULT_TABLE_VIEW_ORDERING,
  rootFirstTableViewOrdering,
  type TableViewOrdering,
} from "@repo/app/documents/lib/table-view-pipeline";
import { describe, expect, it } from "vitest";

const PROJECT = { id: "project-1", name: "Apollo" };
const NO_ROW_OPTIONS = () => ({});

describe("ISS-12929 724-F5 board sort parity: browser comparators", () => {
  it("covers every sort key in both directions", () => {
    const covered = new Set(
      BOARD_SORT_PARITY_CASES.map(
        (parityCase) => `${parityCase.by}:${parityCase.direction}`
      )
    );
    for (const by of Object.values(ProjectArtifactBoardSort)) {
      if (by === ProjectArtifactBoardSort.StackRank) {
        continue;
      }
      for (const direction of Object.values(
        ProjectArtifactBoardSortDirection
      )) {
        expect(covered).toContain(`${by}:${direction}`);
      }
    }
  });

  for (const parityCase of BOARD_SORT_PARITY_CASES) {
    for (const ordering of ORDERINGS) {
      it(`${parityCase.by} ${parityCase.direction} (${ordering.name})`, () => {
        expect(clientOrder(parityCase, ordering.value)).toEqual(
          parityCase.expected
        );
      });
    }
  }
});

describe("ISS-13971 board sort parity: projected Branch statuses", () => {
  const branchRows: BoardSortParityRow[] = [
    BranchStatus.Review,
    BranchStatus.Blocked,
    BranchStatus.Open,
    BranchStatus.Merged,
  ].map((status, index) => ({
    assignee: null,
    key: `branch-${status}`,
    name: `branch ${status}`,
    priority: null,
    slug: null,
    status,
    subtype: null,
    type: ArtifactType.Branch,
    updatedMinutes: index,
  }));
  const ascending = [
    `branch-${BranchStatus.Merged}`,
    `branch-${BranchStatus.Blocked}`,
    `branch-${BranchStatus.Open}`,
    `branch-${BranchStatus.Review}`,
  ];

  for (const ordering of ORDERINGS) {
    it(`sorts by Status label in both directions (${ordering.name})`, () => {
      const order = (direction: ProjectArtifactBoardSortDirection) =>
        clientOrder(
          { by: ProjectArtifactBoardSort.Status, direction, expected: [] },
          ordering.value,
          branchRows
        );
      expect(order(ProjectArtifactBoardSortDirection.Asc)).toEqual(ascending);
      expect(order(ProjectArtifactBoardSortDirection.Desc)).toEqual(
        [...ascending].reverse()
      );
    });
  }
});

function clientOrder(
  parityCase: BoardSortParityCase,
  ordering: TableViewOrdering,
  rows: readonly BoardSortParityRow[] = BOARD_SORT_PARITY_ROWS
): string[] {
  const artifacts = rows.map(toArtifact);
  const treeData: ProjectTreeDetailsResponse = {
    externalParents: [],
    nodes: artifacts.map((root) => ({ children: [], root })),
  };
  const documents = artifacts.flatMap((artifact) => {
    const row = documentRowFromArtifact(artifact, PROJECT);
    return row ? [row] : [];
  });
  const { groups } = buildSortedGroups({
    documents,
    ordering,
    sortBy: parityCase.by as SortKey,
    sortDir: parityCase.direction,
    treeData,
  });
  return groups.map((group) => group.root.data.id);
}

const ORDERINGS = [
  { name: "default", value: DEFAULT_TABLE_VIEW_ORDERING },
  { name: "rootFirst", value: rootFirstTableViewOrdering(NO_ROW_OPTIONS) },
];

function toArtifact(row: BoardSortParityRow, index: number): DetailedArtifact {
  const updatedAt = new Date(
    BOARD_SORT_PARITY_EPOCH.getTime() + row.updatedMinutes * 60_000
  );
  return {
    assignee: row.assignee
      ? { avatarUrl: null, id: `user-${row.assignee.email}`, ...row.assignee }
      : null,
    assigneeId: row.assignee ? `user-${row.assignee.email}` : null,
    createdAt: BOARD_SORT_PARITY_EPOCH,
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id: row.key,
    name: row.name,
    organizationId: "organization-1",
    priority: row.priority,
    projectId: PROJECT.id,
    slug: row.slug,
    sortOrder: index,
    status: row.status,
    subtype: row.subtype,
    type: row.type,
    updatedAt,
  };
}
