import { artifactStatusLabelRankOrNull } from "@repo/api/src/types/artifact-status-label-order";
import { toDisplayedArtifactStatus } from "@repo/api/src/types/artifact-status-mapping";
import {
  ASSIGNED_TREE_SORT_KEYS,
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
  type AssignedTreeSortValues,
  compareAssignedTreeSortValues,
} from "@repo/api/src/types/assigned-tree-sort";
import { Priority } from "@repo/api/src/types/common";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  SORT_KEYS,
  SortKey,
} from "@repo/app/documents/components/table/sort-keys";
import { STORED_SESSION_STATUS_ROW_OPTIONS } from "@repo/app/documents/lib/row-artifact-status";
import {
  DEFAULT_TABLE_VIEW_ORDERING,
  rootFirstTableViewOrdering,
} from "@repo/app/documents/lib/table-view-pipeline";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { describe, expect, it } from "vitest";

type Assignee = {
  firstName: string | null;
  lastName: string | null;
  email: string;
};

const ZOE: Assignee = {
  email: "zoe@example.com",
  firstName: "Zoe",
  lastName: "Adams",
};
const EMAIL_ONLY: Assignee = {
  email: "aaron@example.com",
  firstName: null,
  lastName: null,
};

type Row = {
  id: string;
  title: string;
  type: DocumentType;
  slug: string;
  updatedAt: Date;
  assignee: Assignee | null;
  status: string;
  priority: Priority | null;
};

const ROWS: readonly Row[] = [
  {
    assignee: ZOE,
    id: "r1",
    priority: Priority.High,
    status: DocumentStatus.Draft,
    slug: "ISS-9",
    title: "apple",
    type: DocumentType.Prd,
    updatedAt: new Date("2026-07-01T00:00:00Z"),
  },
  {
    assignee: null,
    id: "r2",
    priority: Priority.Low,
    status: IssueStatus.Todo,
    slug: "ISS-10",
    title: "Apple",
    type: DocumentType.Feature,
    updatedAt: new Date("2026-05-01T00:00:00Z"),
  },
  {
    assignee: EMAIL_ONLY,
    id: "r3",
    priority: null,
    status: DocumentStatus.InReview,
    slug: "ISS-100",
    title: "Äpple",
    type: DocumentType.ImplementationPlan,
    updatedAt: new Date("2026-06-01T00:00:00Z"),
  },
  {
    assignee: ZOE,
    id: "r4",
    priority: Priority.Urgent,
    status: DocumentStatus.Approved,
    slug: "PRD-2",
    title: "_leading",
    type: DocumentType.Template,
    updatedAt: new Date("2026-07-01T00:00:00Z"),
  },
  {
    assignee: null,
    id: "r5",
    priority: Priority.Medium,
    status: "LEGACY_STATE",
    slug: "",
    title: "10th",
    type: DocumentType.Doc,
    updatedAt: new Date("2026-05-01T00:00:00Z"),
  },
];

function rowItem(row: Row): DocumentRowItem {
  return {
    data: {
      ...createMockDocument({
        id: row.id,
        slug: row.slug,
        title: row.title,
        type: row.type,
      }),
      assignee: row.assignee === null ? null : { ...row.assignee, id: row.id },
      assigneeId: row.assignee === null ? null : row.id,
      priority: row.priority,
      status: row.status,
      updatedAt: row.updatedAt,
    } as DocumentWithProject,
    kind: "document",
  };
}

function sortValues(row: Row): AssignedTreeSortValues {
  return {
    assigneeDisplayName:
      row.assignee === null ? null : getUserDisplayName(row.assignee),
    priority: row.priority,
    slug: row.slug,
    statusLabelRank: artifactStatusLabelRankOrNull(
      toDisplayedArtifactStatus(row.type, row.status)
    ),
    title: row.title,
    type: row.type,
    updatedAt: row.updatedAt,
  };
}

const EVERY_DIRECTION = Object.values(AssignedTreeSortDirection);

describe("assigned-tree sort vocabulary (ISS-12636)", () => {
  it("runs on a host whose collation the board's comparators can match", () => {
    const hostRanksAccentAfterA =
      "Äpple".localeCompare("apple") > 0 && "Äpple".localeCompare("banana") < 0;

    expect(hostRanksAccentAfterA).toBe(true);
  });

  it("names only columns the board itself sorts by", () => {
    const clientKeys = new Set<string>(SORT_KEYS);

    for (const key of ASSIGNED_TREE_SORT_KEYS) {
      expect(clientKeys).toContain(key);
    }
  });

  it("leaves the board's remaining columns to the client", () => {
    const serverKeys = new Set<string>(ASSIGNED_TREE_SORT_KEYS);
    const clientOnly = SORT_KEYS.filter((key) => !serverKeys.has(key));

    expect([...clientOnly].sort()).toEqual(["stackRank"]);
  });

  it("applies no board sort for the one column it leaves to the client", () => {
    const config =
      DEFAULT_TABLE_VIEW_ORDERING.itemSortConfigs[SortKey.StackRank];

    expect(config?.comparator ?? config?.directedComparator).toBeUndefined();
  });

  it("has a board comparator for every column it claims", () => {
    for (const key of ASSIGNED_TREE_SORT_KEYS) {
      const config = DEFAULT_TABLE_VIEW_ORDERING.itemSortConfigs[key];

      expect(config?.comparator ?? config?.directedComparator).toBeDefined();
    }
  });

  it("declares no tieBreak on any column the server orders, which every SQL mirror of this sort assumes", () => {
    for (const key of ASSIGNED_TREE_SORT_KEYS) {
      const config = DEFAULT_TABLE_VIEW_ORDERING.itemSortConfigs[key];

      expect(config?.tieBreak).toBeUndefined();
    }
  });

  it("orders each shared column exactly as the board's own comparator does", () => {
    for (const key of ASSIGNED_TREE_SORT_KEYS) {
      const config = DEFAULT_TABLE_VIEW_ORDERING.itemSortConfigs[key];
      if (!(config?.comparator || config?.directedComparator)) {
        throw new Error(`no board comparator for ${key}`);
      }

      for (const direction of EVERY_DIRECTION) {
        const board = [...ROWS]
          .sort((left, right) =>
            config.directedComparator
              ? config.directedComparator(
                  rowItem(left),
                  rowItem(right),
                  direction
                )
              : (config.comparator?.(rowItem(left), rowItem(right)) ?? 0) *
                (direction === AssignedTreeSortDirection.Asc ? 1 : -1)
          )
          .map((row) => row.id);
        const server = [...ROWS]
          .sort((left, right) =>
            compareAssignedTreeSortValues(sortValues(left), sortValues(right), {
              direction,
              key,
            })
          )
          .map((row) => row.id);

        expect({ direction, key, order: server }).toEqual({
          direction,
          key,
          order: board,
        });
      }
    }
  });

  it("orders status the way the rootFirst ordering's own comparator does", () => {
    const ordering = rootFirstTableViewOrdering(
      STORED_SESSION_STATUS_ROW_OPTIONS
    );
    const config = ordering.itemSortConfigs[AssignedTreeSortKey.Status];
    const directed = config?.directedComparator;
    if (!directed) {
      throw new Error("rootFirst leaves no directed status comparator");
    }

    for (const direction of EVERY_DIRECTION) {
      const board = [...ROWS]
        .sort((left, right) =>
          directed(rowItem(left), rowItem(right), direction)
        )
        .map((row) => row.id);
      const server = [...ROWS]
        .sort((left, right) =>
          compareAssignedTreeSortValues(sortValues(left), sortValues(right), {
            direction,
            key: AssignedTreeSortKey.Status,
          })
        )
        .map((row) => row.id);

      expect({ direction, order: server }).toEqual({ direction, order: board });
    }
  });

  it("agrees that a slug's digit run is a magnitude", () => {
    const comparator =
      DEFAULT_TABLE_VIEW_ORDERING.itemSortConfigs[AssignedTreeSortKey.Slug]
        ?.comparator;
    if (!comparator) {
      throw new Error("no board comparator for slug");
    }
    const board = [...ROWS]
      .sort((left, right) => comparator(rowItem(left), rowItem(right)))
      .map((row) => row.slug)
      .filter(Boolean);

    expect(board).toEqual(["ISS-9", "ISS-10", "ISS-100", "PRD-2"]);
  });
});
