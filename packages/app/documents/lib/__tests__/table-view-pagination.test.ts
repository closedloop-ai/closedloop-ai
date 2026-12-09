import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import type {
  ProjectTreeResponse,
  TreeChild,
  TreeNode,
} from "@repo/api/src/types/project-tree";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import { makeTreeArtifact } from "@repo/app/documents/lib/__tests__/tree-fixtures";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { buildDocumentGridGroups } from "@repo/app/documents/lib/documents-grid-groups";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { STORED_SESSION_STATUS_ROW_OPTIONS } from "@repo/app/documents/lib/row-artifact-status";
import {
  buildSortedGroups,
  DEFAULT_TABLE_VIEW_ORDERING,
  rootFirstTableViewOrdering,
  type TableViewOrdering,
} from "@repo/app/documents/lib/table-view-pipeline";
import { describe, expect, test } from "vitest";
import {
  buildTableViewPagePlan,
  countTableViewRows,
  pageTableView,
} from "../table-view-pagination";

function doc(
  id: string,
  projectId = "p1",
  status: string = DocumentStatus.Draft
): DocumentRowData {
  return {
    id,
    title: id,
    slug: id,
    type: DocumentType.Prd,
    subtype: null,
    status,
    priority: Priority.Medium,
    projectId,
    project: null,
    assignee: null,
    updatedAt: "2026-07-01T00:00:00.000Z",
  } as unknown as DocumentRowData;
}

function branchNode(id: string): TreeNode {
  return {
    root: {
      id,
      type: ArtifactType.Branch,
      name: id,
      status: "OPEN",
      updatedAt: "2026-07-01T00:00:00.000Z",
    } as unknown as TreeNode["root"],
    children: [],
  };
}

function docNodeWithBranchChild(docId: string, branchId: string): TreeNode {
  const child: TreeChild = {
    id: branchId,
    type: ArtifactType.Branch,
    name: branchId,
    status: "OPEN",
    updatedAt: "2026-07-01T00:00:00.000Z",
    linkType: LinkType.Produces,
    depth: 1,
    parentId: docId,
  } as unknown as TreeChild;
  return {
    root: {
      id: docId,
      type: ArtifactType.Document,
      name: docId,
      status: "DRAFT",
      updatedAt: "2026-07-01T00:00:00.000Z",
    } as unknown as TreeNode["root"],
    children: [child],
  };
}

function branchRootWithBranchChild(rootId: string, childId: string): TreeNode {
  const child: TreeChild = {
    id: childId,
    type: ArtifactType.Branch,
    name: childId,
    status: "OPEN",
    updatedAt: "2026-07-01T00:00:00.000Z",
    linkType: LinkType.Produces,
    depth: 1,
    parentId: rootId,
  } as unknown as TreeChild;
  return { ...branchNode(rootId), children: [child] };
}

function renderedBranchIds(
  treeData: ProjectTreeResponse | null | undefined
): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const node of treeData?.nodes ?? []) {
    for (const entity of [node.root, ...node.children]) {
      if (entity.type === ArtifactType.Branch && !seen.has(entity.id)) {
        seen.add(entity.id);
        ids.push(entity.id);
      }
    }
  }
  return ids;
}

function tree(nodes: TreeNode[]): ProjectTreeResponse {
  return { nodes, externalParents: [] };
}

const baseInput = {
  filterCategory: "all" as const,
  applyProjectFilters: undefined,
  sortBy: null,
  sortDir: "asc" as const,
  groupBy: GroupByMode.None,
};

describe("countTableViewRows — one honest total across all three streams", () => {
  test("counts documents plus tree roots once, not double, for entities in both streams", () => {
    const documents = [doc("doc-1"), doc("doc-2")];
    const treeData = tree([docNodeWithBranchChild("doc-1", "branch-1")]);

    expect(countTableViewRows({ ...baseInput, documents, treeData })).toBe(2);
  });

  test("counts branch/session tree roots that have no backing document", () => {
    const documents = [doc("doc-1")];
    const treeData = tree([branchNode("branch-1"), branchNode("branch-2")]);

    expect(countTableViewRows({ ...baseInput, documents, treeData })).toBe(3);
  });
});

describe("countTableViewRows — filters apply to the FULL merged set", () => {
  test("a project filter narrows the count across documents and branches", () => {
    const documents = [doc("alpha"), doc("beta")];
    const treeData = tree([branchNode("alpha-branch"), branchNode("zeta")]);

    expect(
      countTableViewRows({
        ...baseInput,
        documents,
        treeData,
        applyProjectFilters: (items) =>
          items.filter((item) => item.data.id.startsWith("alpha")),
      })
    ).toBe(2);
  });
});

describe("pageTableView — honest total + correct paged slice", () => {
  test("total is the full root count while the slice is bounded by page size", () => {
    const documents = Array.from({ length: 5 }, (_u, i) => doc(`doc-${i}`));
    const result = pageTableView({
      ...baseInput,
      documents,
      treeData: null,
      page: 0,
      pageSize: 2,
    });

    expect(result.total).toBe(5);
    expect(result.pagedDocuments.map((d) => d.id)).toEqual(["doc-0", "doc-1"]);
  });

  test("later page slices the correct window", () => {
    const documents = Array.from({ length: 5 }, (_u, i) => doc(`doc-${i}`));
    const result = pageTableView({
      ...baseInput,
      documents,
      treeData: null,
      page: 2,
      pageSize: 2,
    });

    expect(result.total).toBe(5);
    expect(result.pagedDocuments.map((d) => d.id)).toEqual(["doc-4"]);
  });

  test("a paged tree root carries its nested children (nesting not broken by paging)", () => {
    const documents = [doc("doc-1")];
    const treeData = tree([docNodeWithBranchChild("doc-1", "branch-1")]);
    const result = pageTableView({
      ...baseInput,
      documents,
      treeData,
      page: 0,
      pageSize: 10,
    });

    expect(result.pagedTreeData?.nodes).toHaveLength(1);
    expect(result.pagedTreeData?.nodes[0].children.map((c) => c.id)).toEqual([
      "branch-1",
    ]);
    expect(result.pagedDocuments.map((d) => d.id)).toContain("doc-1");
  });

  test("a tree root that pages out is excluded from the page's tree subset", () => {
    const treeData = tree([branchNode("branch-1"), branchNode("branch-2")]);
    const result = pageTableView({
      ...baseInput,
      documents: [],
      treeData,
      page: 0,
      pageSize: 1,
    });

    expect(result.total).toBe(2);
    expect(result.pagedTreeData?.nodes.map((n) => n.root.id)).toEqual([
      "branch-1",
    ]);
  });

  test("the paged tree keeps flat parent context for the roots on the page (whitlockk, PR #6745)", () => {
    const treeData: ProjectTreeResponse = {
      ...tree([branchNode("branch-1"), branchNode("branch-2")]),
      flatParents: [
        {
          childId: "branch-1",
          parent: makeTreeArtifact("plan-1", ArtifactType.Document),
          linkType: LinkType.Produces,
        },
        {
          childId: "branch-2",
          parent: makeTreeArtifact("plan-2", ArtifactType.Document),
          linkType: LinkType.Produces,
        },
      ],
    };

    const result = pageTableView({
      ...baseInput,
      documents: [],
      treeData,
      page: 0,
      pageSize: 1,
    });

    expect(result.pagedTreeData?.nodes.map((n) => n.root.id)).toEqual([
      "branch-1",
    ]);
    expect(result.pagedTreeData?.flatParents?.map((e) => e.childId)).toEqual([
      "branch-1",
    ]);
  });

  test("no double-count: an entity in both streams is one root and one paged document", () => {
    const documents = [doc("doc-1"), doc("doc-2")];
    const treeData = tree([docNodeWithBranchChild("doc-1", "branch-1")]);
    const result = pageTableView({
      ...baseInput,
      documents,
      treeData,
      page: 0,
      pageSize: 10,
    });

    expect(result.total).toBe(2);
    const doc1Count = result.pagedDocuments.filter(
      (d) => d.id === "doc-1"
    ).length;
    expect(doc1Count).toBe(1);
  });
});

describe("pageTableView — grouped order drives page membership", () => {
  test("groupBy=Status slices the page in section order, not input/sort order", () => {
    const documents = [
      doc("approved-doc", "p1", DocumentStatus.Approved),
      doc("draft-doc", "p1", DocumentStatus.Draft),
    ];

    const ungrouped = pageTableView({
      ...baseInput,
      documents,
      treeData: null,
      page: 0,
      pageSize: 1,
    });
    expect(ungrouped.pagedDocuments.map((d) => d.id)).toEqual(["approved-doc"]);

    const grouped = pageTableView({
      ...baseInput,
      groupBy: GroupByMode.Status,
      documents,
      treeData: null,
      page: 0,
      pageSize: 1,
    });
    expect(grouped.pagedDocuments.map((d) => d.id)).toEqual(["draft-doc"]);
  });

  test("grouped pages are disjoint and cover every root exactly once", () => {
    const documents = [
      doc("approved-doc", "p1", DocumentStatus.Approved),
      doc("draft-doc", "p1", DocumentStatus.Draft),
      doc("obsolete-doc", "p1", DocumentStatus.Obsolete),
    ];
    const grouped = { ...baseInput, groupBy: GroupByMode.Status };

    const page0 = pageTableView({
      ...grouped,
      documents,
      treeData: null,
      page: 0,
      pageSize: 2,
    });
    const page1 = pageTableView({
      ...grouped,
      documents,
      treeData: null,
      page: 1,
      pageSize: 2,
    });

    const ids0 = new Set(page0.pagedDocuments.map((d) => d.id));
    const ids1 = new Set(page1.pagedDocuments.map((d) => d.id));
    expect(ids0).toEqual(new Set(["draft-doc", "approved-doc"]));
    expect(ids1).toEqual(new Set(["obsolete-doc"]));
    expect([...ids0].filter((id) => ids1.has(id))).toEqual([]);
    expect(new Set([...ids0, ...ids1]).size).toBe(3);
  });
});

describe("pageTableView — branches tab", () => {
  test("counts and pages branch rows collected from the tree", () => {
    const treeData = tree([
      branchNode("branch-1"),
      docNodeWithBranchChild("doc-1", "branch-2"),
    ]);
    const result = pageTableView({
      ...baseInput,
      filterCategory: "branches",
      documents: [doc("doc-1")],
      treeData,
      page: 0,
      pageSize: 10,
    });

    expect(result.total).toBe(2);
    expect(result.pagedDocuments).toEqual([]);
  });

  test("dedupes a branch that is both a tree root and another node's child", () => {
    const treeData = tree([
      branchNode("branch-1"),
      docNodeWithBranchChild("doc-1", "branch-1"),
    ]);
    const result = pageTableView({
      ...baseInput,
      filterCategory: "branches",
      documents: [doc("doc-1")],
      treeData,
      page: 0,
      pageSize: 10,
    });

    expect(result.total).toBe(1);
  });

  test("prunes a node's branch children to the current page's slice", () => {
    const node: TreeNode = {
      root: {
        id: "doc-1",
        type: ArtifactType.Document,
        name: "doc-1",
        status: DocumentStatus.Draft,
        updatedAt: "2026-07-01T00:00:00.000Z",
      } as unknown as TreeNode["root"],
      children: ["b-1", "b-2", "b-3"].map(
        (id) =>
          ({
            id,
            type: ArtifactType.Branch,
            name: id,
            status: "OPEN",
            updatedAt: "2026-07-01T00:00:00.000Z",
            linkType: LinkType.Produces,
            depth: 1,
            parentId: "doc-1",
          }) as unknown as TreeChild
      ),
    };
    const result = pageTableView({
      ...baseInput,
      filterCategory: "branches",
      documents: [],
      treeData: tree([node]),
      page: 0,
      pageSize: 2,
    });

    expect(result.total).toBe(3);
    const paged = result.pagedTreeData?.nodes[0]?.children.map((c) => c.id);
    expect(paged).toEqual(["b-1", "b-2"]);
  });

  test("does not repeat a branch root on the page that holds only its child", () => {
    const treeData = tree([branchRootWithBranchChild("branch-a", "branch-b")]);
    const pageOf = (page: number) =>
      pageTableView({
        ...baseInput,
        filterCategory: "branches",
        documents: [],
        treeData,
        page,
        pageSize: 1,
      });

    const first = pageOf(0);
    const second = pageOf(1);

    expect(first.total).toBe(2);
    expect(renderedBranchIds(first.pagedTreeData)).toEqual(["branch-a"]);
    expect(renderedBranchIds(second.pagedTreeData)).toEqual(["branch-b"]);
  });

  test("keeps a branch nested when its root is on the same page", () => {
    const treeData = tree([branchRootWithBranchChild("branch-a", "branch-b")]);
    const result = pageTableView({
      ...baseInput,
      filterCategory: "branches",
      documents: [],
      treeData,
      page: 0,
      pageSize: 10,
    });

    expect(result.pagedTreeData?.nodes).toHaveLength(1);
    expect(renderedBranchIds(result.pagedTreeData)).toEqual([
      "branch-a",
      "branch-b",
    ]);
  });

  test("emits a branch once when it is both a node root and another node's child", () => {
    const treeData = tree([
      branchNode("branch-b"),
      branchRootWithBranchChild("branch-a", "branch-b"),
    ]);
    const result = pageTableView({
      ...baseInput,
      filterCategory: "branches",
      documents: [],
      treeData,
      page: 1,
      pageSize: 1,
    });

    expect(result.total).toBe(2);
    expect(renderedBranchIds(result.pagedTreeData)).toEqual(["branch-a"]);
  });
});

const PAGE_PLAN_SIZE = 10;

function statusDocs(
  status: string,
  prefix: string,
  count: number
): DocumentRowData[] {
  return Array.from({ length: count }, (_u, i) =>
    doc(`${prefix}-${i}`, "p1", status)
  );
}

function groupedStatusBoard(): DocumentRowData[] {
  return [
    ...statusDocs(DocumentStatus.Draft, "draft", 6),
    ...statusDocs(DocumentStatus.InReview, "review", 7),
    ...statusDocs(DocumentStatus.Approved, "approved", 25),
  ];
}

function groupedStatusPlan() {
  return buildTableViewPagePlan(
    {
      ...baseInput,
      documents: groupedStatusBoard(),
      treeData: null,
      groupBy: GroupByMode.Status,
    },
    PAGE_PLAN_SIZE
  );
}

describe("buildTableViewPagePlan — sections stay whole across page boundaries", () => {
  test("a section that would straddle the boundary starts a fresh page instead of splitting", () => {
    const plan = groupedStatusPlan();

    expect(plan?.pages[0]?.ids).toEqual([
      "draft-0",
      "draft-1",
      "draft-2",
      "draft-3",
      "draft-4",
      "draft-5",
    ]);
    expect(plan?.pages[1]?.ids).toEqual([
      "review-0",
      "review-1",
      "review-2",
      "review-3",
      "review-4",
      "review-5",
      "review-6",
    ]);
  });

  test("only a section larger than one page splits, and its spill pages say so", () => {
    const plan = groupedStatusPlan();

    expect(plan?.pages.map((page) => page.ids.length)).toEqual([
      6, 7, 10, 10, 5,
    ]);
    expect([...(plan?.pages[2]?.continuedSectionKeys ?? [])]).toEqual([]);
    expect([...(plan?.pages[3]?.continuedSectionKeys ?? [])]).toEqual([
      DocumentStatus.Approved,
    ]);
    expect([...(plan?.pages[4]?.continuedSectionKeys ?? [])]).toEqual([
      DocumentStatus.Approved,
    ]);
  });

  test("every row lands on exactly one page — nothing is dropped or repeated", () => {
    const plan = groupedStatusPlan();
    const placed = (plan?.pages ?? []).flatMap((page) => page.ids);

    expect(placed).toHaveLength(38);
    expect(new Set(placed).size).toBe(38);
    expect(new Set(placed)).toEqual(
      new Set(groupedStatusBoard().map((d) => d.id))
    );
  });

  test("sectionTotals are the FULL-list per-status counts, not any page's slice", () => {
    const plan = groupedStatusPlan();

    expect(plan?.sectionTotals.get(DocumentStatus.Draft)).toBe(6);
    expect(plan?.sectionTotals.get(DocumentStatus.InReview)).toBe(7);
    expect(plan?.sectionTotals.get(DocumentStatus.Approved)).toBe(25);
  });

  test("an ungrouped board has no plan, so it keeps fixed pageSize slicing", () => {
    expect(
      buildTableViewPagePlan(
        {
          ...baseInput,
          documents: groupedStatusBoard(),
          treeData: null,
          groupBy: GroupByMode.None,
        },
        PAGE_PLAN_SIZE
      )
    ).toBeNull();
  });

  test("floors a non-positive page size at 1 instead of looping on an unplaceable section", () => {
    const plan = buildTableViewPagePlan(
      {
        ...baseInput,
        documents: statusDocs(DocumentStatus.Draft, "draft", 3),
        treeData: null,
        groupBy: GroupByMode.Status,
      },
      0
    );

    expect(plan?.pages.map((page) => page.ids)).toEqual([
      ["draft-0"],
      ["draft-1"],
      ["draft-2"],
    ]);
  });

  test("an empty board plans no pages and claims no section population", () => {
    const plan = buildTableViewPagePlan(
      {
        ...baseInput,
        documents: [],
        treeData: null,
        groupBy: GroupByMode.Status,
      },
      PAGE_PLAN_SIZE
    );

    expect(plan?.pages).toEqual([]);
    expect(plan?.sectionTotals.size).toBe(0);
  });
});

describe("pageTableView — explicit plan membership", () => {
  test("renders exactly the plan's page, not the fixed slice at that index", () => {
    const result = pageTableView({
      ...baseInput,
      documents: groupedStatusBoard(),
      treeData: null,
      groupBy: GroupByMode.Status,
      page: 1,
      pageSize: PAGE_PLAN_SIZE,
      pageIds: groupedStatusPlan()?.pages[1]?.ids,
    });

    expect(result.pagedDocuments.map((d) => d.id)).toEqual([
      "review-0",
      "review-1",
      "review-2",
      "review-3",
      "review-4",
      "review-5",
      "review-6",
    ]);
    expect(result.total).toBe(38);
  });
});

const ROOT_FIRST_ORDERING = rootFirstTableViewOrdering(
  STORED_SESSION_STATUS_ROW_OPTIONS
);
const PARTITION_PAGE_SIZE = 2;

function partitionDocuments(): DocumentRowData[] {
  return [
    doc("d-garbage", "p1", "GARBAGE"),
    doc("d-executed", "p1", DocumentStatus.Executed),
    doc("d-draft", "p1", DocumentStatus.Draft),
    doc("d-approved", "p1", DocumentStatus.Approved),
    doc("d-review", "p1", DocumentStatus.InReview),
  ];
}

const PARTITION_ORACLE = [
  "d-draft",
  "d-review",
  "branch-open",
  "d-approved",
  "d-executed",
  "d-garbage",
];

const partitionInput = {
  ...baseInput,
  documents: partitionDocuments(),
  treeData: tree([branchNode("branch-open")]),
  sortBy: SortKey.Status,
  sortDir: "asc" as const,
};

const UNGROUPED_LABEL_ORACLE = [
  "d-approved",
  "d-executed",
  "d-draft",
  "d-review",
  "branch-open",
  "d-garbage",
];

describe("ISS-9437 partition proof — ungrouped", () => {
  test.each([
    ["root-first", ROOT_FIRST_ORDERING],
    ["default", DEFAULT_TABLE_VIEW_ORDERING],
  ])(
    "the %s pages concatenate to the label-ordered corpus",
    (_name, ordering) => {
      expect(concatenatePages(ordering, ordering)).toEqual(
        UNGROUPED_LABEL_ORACLE
      );
    }
  );

  test("a paginator and a view on different orderings still agree on rows", () => {
    expect(
      concatenatePages(ROOT_FIRST_ORDERING, DEFAULT_TABLE_VIEW_ORDERING)
    ).toEqual(UNGROUPED_LABEL_ORACLE);
  });
});

describe("ISS-9437 partition proof — grouped, through the section-aware plan", () => {
  test("the planned pages concatenate to the full ordered corpus", () => {
    const input = {
      ...partitionInput,
      groupBy: GroupByMode.Status,
      ordering: ROOT_FIRST_ORDERING,
    };
    const plan = buildTableViewPagePlan(input, PARTITION_PAGE_SIZE);
    expect(plan).not.toBeNull();

    const rendered = (plan?.pages ?? []).flatMap((planPage) => {
      const page = pageTableView({
        ...input,
        page: 0,
        pageSize: PARTITION_PAGE_SIZE,
        pageIds: planPage.ids,
      });
      const { groups } = buildSortedGroups({
        treeData: page.pagedTreeData ?? null,
        documents: page.pagedDocuments,
        sortBy: input.sortBy,
        sortDir: input.sortDir,
        ordering: ROOT_FIRST_ORDERING,
      });
      return buildDocumentGridGroups({
        groupBy: GroupByMode.Status,
        isGroupedView: true,
        groups,
        flatItems: [],
        groupOptions: ROOT_FIRST_ORDERING.groupOptions,
      }).flatMap((section) => section.items.map((item) => item.data.id));
    });

    expect(rendered).toEqual(PARTITION_ORACLE);
  });
});

function concatenatePages(
  pagingOrdering: TableViewOrdering,
  viewOrdering: TableViewOrdering
): string[] {
  const input = { ...partitionInput, ordering: pagingOrdering };
  const total = countTableViewRows(input);
  const pages = Math.ceil(total / PARTITION_PAGE_SIZE);
  const rendered: string[] = [];
  for (let page = 0; page < pages; page++) {
    const slice = pageTableView({
      ...input,
      page,
      pageSize: PARTITION_PAGE_SIZE,
    });
    const { groups } = buildSortedGroups({
      treeData: slice.pagedTreeData ?? null,
      documents: slice.pagedDocuments,
      sortBy: input.sortBy,
      sortDir: input.sortDir,
      ordering: viewOrdering,
    });
    rendered.push(...groups.map((group) => group.groupKey));
  }
  return rendered;
}
