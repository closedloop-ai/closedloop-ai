import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import {
  ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import {
  type AssignedTreeSort,
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { ArtifactSubtype, ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  resolveTreeAnchors,
  type TreeAnchorFilters,
} from "@/app/artifacts/assigned-artifact-tree-anchors";
import { resolveRootPage } from "@/app/artifacts/assigned-artifact-tree-root-page";
import { resolveRootSectionPage } from "@/app/artifacts/assigned-tree-root-sections";
import { documentListRead } from "@/app/documents/document-list-read";
import { resolveDocumentSectionPage } from "@/app/documents/document-list-sections";
import { generateSlug } from "@/app/documents/document-utils";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const organizations = createCommittedTestOrganizationTracker();

const ID = {
  highShared: "cafe0000-0000-7000-8000-000000000001",
  highOnlyTag: "cafe0000-0000-7000-8000-000000000002",
  lowShared: "cafe0000-0000-7000-8000-000000000003",
  unsetUntagged: "cafe0000-0000-7000-8000-000000000004",
  lowFavorited: "cafe0000-0000-7000-8000-000000000005",
  otherAssignee: "cafe0000-0000-7000-8000-000000000006",
  doneIssue: "cafe0000-0000-7000-8000-000000000007",
  executedPrd: "cafe0000-0000-7000-8000-000000000008",
  approvedPrd: "cafe0000-0000-7000-8000-000000000009",
  executedNullSubtype: "cafe0000-0000-7000-8000-00000000000a",
  todoNullSubtype: "cafe0000-0000-7000-8000-00000000000b",
} as const;

type SeedRow = {
  id: string;
  slug: string;
  priority: Priority | null;
  subtype?: ArtifactSubtype | null;
  status?: string;
  createdAt?: Date;
  updatedAt?: Date;
  ofOtherAssignee?: true;
};

const SEED_UPDATED_AT = new Date("2026-02-01T00:00:00.000Z");

const WINDOW_FROM = new Date("2026-03-10T00:00:00.000Z");
const WINDOW_TO = new Date("2026-03-20T23:59:59.999Z");
const BEFORE_WINDOW = new Date("2026-03-09T23:59:59.999Z");

const SEED_ROWS: readonly SeedRow[] = [
  {
    id: ID.highShared,
    slug: "ISS-9",
    priority: Priority.High,
    createdAt: WINDOW_FROM,
    updatedAt: BEFORE_WINDOW,
  },
  {
    id: ID.highOnlyTag,
    slug: "ISS-10",
    priority: Priority.High,
    updatedAt: WINDOW_TO,
  },
  {
    id: ID.lowShared,
    slug: "ISS-100",
    priority: Priority.Low,
    subtype: ArtifactSubtype.IMPLEMENTATION_PLAN,
    status: DocumentStatus.Draft,
    updatedAt: new Date("2026-02-04T00:00:00.000Z"),
  },
  {
    id: ID.unsetUntagged,
    slug: "PRD-2",
    priority: null,
    subtype: ArtifactSubtype.PRD,
    status: DocumentStatus.Draft,
    updatedAt: new Date("2026-02-02T00:00:00.000Z"),
  },
  {
    id: ID.lowFavorited,
    slug: "ISS-11",
    priority: Priority.Low,
    subtype: ArtifactSubtype.DOC,
    status: DocumentStatus.Draft,
    updatedAt: new Date("2026-02-05T00:00:00.000Z"),
  },
  {
    id: ID.otherAssignee,
    slug: "ISS-12",
    priority: Priority.High,
    ofOtherAssignee: true,
  },
  {
    id: ID.doneIssue,
    updatedAt: new Date("2026-02-03T00:00:00.000Z"),
    slug: "ISS-13",
    priority: Priority.Urgent,
    status: IssueStatus.Done,
  },
  {
    id: ID.executedPrd,
    updatedAt: new Date("2026-02-07T00:00:00.000Z"),
    slug: "PRD-3",
    priority: Priority.Urgent,
    subtype: ArtifactSubtype.PRD,
    status: DocumentStatus.Executed,
  },
  {
    id: ID.approvedPrd,
    updatedAt: new Date("2026-02-06T00:00:00.000Z"),
    slug: "PRD-4",
    priority: Priority.Urgent,
    subtype: ArtifactSubtype.PRD,
    status: DocumentStatus.Approved,
  },
  {
    id: ID.executedNullSubtype,
    updatedAt: new Date("2026-02-08T00:00:00.000Z"),
    slug: "DOC-1",
    priority: Priority.Urgent,
    subtype: null,
    status: DocumentStatus.Executed,
  },
  {
    id: ID.todoNullSubtype,
    updatedAt: new Date("2026-02-09T00:00:00.000Z"),
    slug: "DOC-2",
    priority: Priority.Urgent,
    subtype: null,
    status: IssueStatus.Todo,
  },
];

function titleOf(row: SeedRow): string {
  return `parity-${row.id.slice(-2)}`;
}

const EVERY_DOCUMENT = [
  ID.highShared,
  ID.highOnlyTag,
  ID.lowShared,
  ID.unsetUntagged,
  ID.lowFavorited,
  ID.doneIssue,
  ID.executedPrd,
  ID.approvedPrd,
  ID.executedNullSubtype,
  ID.todoNullSubtype,
];

type Fixture = {
  organizationId: string;
  assigneeId: string;
  viewerUserId: string;
  sharedTagId: string;
  onlyTagId: string;
};

let fixture: Fixture;

async function seedFixture(): Promise<Fixture> {
  const organizationId = await organizations.create();
  const assignee = await createTestUser(organizationId);
  const viewer = await createTestUser(organizationId);
  const otherAssignee = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, assignee.id, {
    name: "Parity Project",
  });

  for (const row of SEED_ROWS) {
    await withDb((db) =>
      db.artifact.create({
        data: {
          id: row.id,
          name: titleOf(row),
          slug: row.slug,
          type: ArtifactType.DOCUMENT,
          subtype:
            row.subtype === undefined ? ArtifactSubtype.ISSUE : row.subtype,
          status: row.status ?? IssueStatus.Todo,
          priority: row.priority,
          organizationId,
          createdById: assignee.id,
          assigneeId: row.ofOtherAssignee ? otherAssignee.id : assignee.id,
          projectId,
          ...(row.createdAt === undefined ? {} : { createdAt: row.createdAt }),
        },
        select: { id: true },
      })
    );
    if (row.updatedAt !== undefined) {
      await withDb((db) =>
        db.$executeRaw(
          Prisma.sql`UPDATE artifacts SET updated_at = ${row.updatedAt} WHERE id = ${row.id}::uuid`
        )
      );
    }
  }

  const sharedTag = await withDb((db) =>
    db.tag.create({
      data: {
        organizationId,
        name: "parity-tag-shared",
        color: "#123456",
        createdById: assignee.id,
        tagArtifacts: {
          create: [{ artifactId: ID.highShared }, { artifactId: ID.lowShared }],
        },
      },
      select: { id: true },
    })
  );
  const onlyTag = await withDb((db) =>
    db.tag.create({
      data: {
        organizationId,
        name: "parity-tag-only",
        color: "#654321",
        createdById: assignee.id,
        tagArtifacts: { create: [{ artifactId: ID.highOnlyTag }] },
      },
      select: { id: true },
    })
  );

  await withDb((db) =>
    db.favoriteArtifact.createMany({
      data: [
        { userId: viewer.id, artifactId: ID.lowFavorited },
        { userId: assignee.id, artifactId: ID.unsetUntagged },
      ],
    })
  );

  return {
    organizationId,
    assigneeId: assignee.id,
    viewerUserId: viewer.id,
    sharedTagId: sharedTag.id,
    onlyTagId: onlyTag.id,
  };
}

async function treeIds(
  filters: TreeAnchorFilters,
  scope: Fixture = fixture
): Promise<string[]> {
  const { ids } = await resolveTreeAnchors(
    scope.assigneeId,
    scope.organizationId,
    scope.viewerUserId,
    filters
  );
  return [...ids].sort();
}

async function listIds(
  filters: TreeAnchorFilters,
  scope: Fixture = fixture
): Promise<string[]> {
  const documents = await documentListRead.findAllDocuments({
    organizationId: scope.organizationId,
    assigneeId: scope.assigneeId,
    viewerUserId: scope.viewerUserId,
    dateWindow: filters.dateWindow,
    favoritesOnly: filters.favoritesOnly,
    hideCompletedItems: filters.hideCompletedItems,
    priority: filters.priority,
    tagIds: filters.tagIds,
  });
  return documents.map((document) => document.id).sort();
}

async function treeSortedIds(sort: AssignedTreeSort): Promise<string[]> {
  const { ids } = await resolveRootPage({
    assigneeId: fixture.assigneeId,
    filters: {},
    limit: PARITY_SORT_LIMIT,
    offset: 0,
    organizationId: fixture.organizationId,
    sort,
    viewerUserId: fixture.viewerUserId,
  });
  return ids;
}

async function listSortedIds(
  sort: AssignedTreeSort,
  page: { limit: number; offset: number } = {
    limit: PARITY_SORT_LIMIT,
    offset: 0,
  }
): Promise<string[]> {
  const documents = await documentListRead.findAllDocuments({
    assigneeId: fixture.assigneeId,
    limit: page.limit,
    offset: page.offset,
    organizationId: fixture.organizationId,
    sort,
    viewerUserId: fixture.viewerUserId,
  });
  return documents.map((document) => document.id);
}

const GROUPED_MODES = [
  ArtifactGroupByMode.Status,
  ArtifactGroupByMode.Priority,
] as const;

const PARITY_SORT_LIMIT = 50;

function orderedValues(
  ids: readonly string[],
  key: ParitySortKey
): (string | number)[] {
  return ids.map((id) => {
    const row = SEED_ROWS.find((seed) => seed.id === id);
    if (!row) {
      throw new Error(`sorted id ${id} is not in the corpus`);
    }
    return PARITY_SORT_VALUE[key](row);
  });
}

const PARITY_SORT_KEYS = [
  AssignedTreeSortKey.Title,
  AssignedTreeSortKey.Slug,
  AssignedTreeSortKey.Type,
  AssignedTreeSortKey.Updated,
] as const;
type ParitySortKey = (typeof PARITY_SORT_KEYS)[number];

const PARITY_SORT_VALUE: Record<
  ParitySortKey,
  (row: SeedRow) => string | number
> = {
  [AssignedTreeSortKey.Slug]: (row) => row.slug,
  [AssignedTreeSortKey.Title]: (row) => titleOf(row),
  [AssignedTreeSortKey.Type]: (row) => String(row.subtype ?? ""),
  [AssignedTreeSortKey.Updated]: (row) =>
    (row.updatedAt ?? SEED_UPDATED_AT).getTime(),
};

type ParityCase = {
  name: string;
  filters: () => TreeAnchorFilters;
  expected: () => readonly string[];
};

const PARITY_CASES: readonly ParityCase[] = [
  {
    name: "a single priority member",
    filters: () => ({ priority: [Priority.High] }),
    expected: () => [ID.highShared, ID.highOnlyTag],
  },
  {
    name: "several priority members, which is a union not an intersection",
    filters: () => ({ priority: [Priority.Low, Priority.High] }),
    expected: () => [
      ID.highShared,
      ID.highOnlyTag,
      ID.lowShared,
      ID.lowFavorited,
    ],
  },
  {
    name: "the unset token, selecting the rows that hold no priority",
    filters: () => ({ priority: [PRIORITY_UNSET_VALUE] }),
    expected: () => [ID.unsetUntagged],
  },
  {
    name: "the unset token ORed with a member",
    filters: () => ({ priority: [Priority.High, PRIORITY_UNSET_VALUE] }),
    expected: () => [ID.highShared, ID.highOnlyTag, ID.unsetUntagged],
  },
  {
    name: "one tag",
    filters: () => ({ tagIds: [fixture.sharedTagId] }),
    expected: () => [ID.highShared, ID.lowShared],
  },
  {
    name: "two tags, as ANY of them rather than all",
    filters: () => ({ tagIds: [fixture.sharedTagId, fixture.onlyTagId] }),
    expected: () => [ID.highShared, ID.lowShared, ID.highOnlyTag],
  },
  {
    name: "favorites, which are the VIEWER's and not the assignee's",
    filters: () => ({ favoritesOnly: true }),
    expected: () => [ID.lowFavorited],
  },
  {
    name: "hide-completed, per vocabulary and keeping APPROVED visible",
    filters: () => ({ hideCompletedItems: true }),
    expected: () => [
      ID.highShared,
      ID.highOnlyTag,
      ID.lowShared,
      ID.unsetUntagged,
      ID.lowFavorited,
      ID.approvedPrd,
      ID.todoNullSubtype,
    ],
  },
  {
    name: "a createdAt window, inclusive on the from bound",
    filters: () => ({
      dateWindow: {
        field: ArtifactDateField.CreatedAt,
        from: WINDOW_FROM,
        to: WINDOW_TO,
      },
    }),
    expected: () => [ID.highShared],
  },
  {
    name: "an updatedAt window, which selects a disjoint set from createdAt",
    filters: () => ({
      dateWindow: {
        field: ArtifactDateField.UpdatedAt,
        from: WINDOW_FROM,
        to: WINDOW_TO,
      },
    }),
    expected: () => [ID.highOnlyTag],
  },
  {
    name: "several facets composed, each still in force",
    filters: () => ({
      priority: [Priority.High],
      tagIds: [fixture.sharedTagId],
    }),
    expected: () => [ID.highShared],
  },
];

describe.skipIf(!hasDatabase)(
  "ISS-12756 /documents and the assigned tree answer one facet alike (Postgres)",
  () => {
    beforeAll(async () => {
      fixture = await seedFixture();
    });

    afterAll(async () => {
      await organizations.cleanup();
    });

    it("selects the same assigned population with no facet at all", async () => {
      const everything = [...EVERY_DOCUMENT].sort();
      const [tree, list] = await Promise.all([treeIds({}), listIds({})]);

      expect({ list, tree }).toEqual({ list: everything, tree: everything });
    });

    it.each(PARITY_CASES)("agrees on $name", async ({ filters, expected }) => {
      const wanted = [...expected()].sort();
      expect(wanted.length).toBeGreaterThan(0);
      expect(wanted.length).toBeLessThan(EVERY_DOCUMENT.length);

      const choice = filters();
      const [tree, list] = await Promise.all([
        treeIds(choice),
        listIds(choice),
      ]);

      expect({ list, tree }).toEqual({ list: wanted, tree: wanted });
    });

    it("agrees that favoritesOnly: false narrows nothing, exactly as omission does", async () => {
      const everything = [...EVERY_DOCUMENT].sort();
      const choice = { favoritesOnly: false };
      const [tree, list] = await Promise.all([
        treeIds(choice),
        listIds(choice),
      ]);

      expect({ list, tree }).toEqual({ list: everything, tree: everything });
    });

    it("agrees that a facet matching nothing returns nothing, not everything", async () => {
      const choice = {
        priority: [Priority.Medium],
        tagIds: [fixture.onlyTagId],
      };
      const [tree, list] = await Promise.all([
        treeIds(choice),
        listIds(choice),
      ]);

      expect({ list, tree }).toEqual({ list: [], tree: [] });
    });

    it.each(PARITY_SORT_KEYS)(
      "orders by %s the same way the tree does, in both directions",
      async (key) => {
        for (const direction of Object.values(AssignedTreeSortDirection)) {
          const sort = { direction, key };
          const [treeOrder, listOrder] = await Promise.all([
            treeSortedIds(sort),
            listSortedIds(sort),
          ]);
          const values = orderedValues(treeOrder, key);
          expect(new Set(values).size).toBeGreaterThan(1);

          const nullGroup =
            direction === AssignedTreeSortDirection.Desc
              ? values.findIndex((value) => value !== "")
              : 0;
          const expected = [
            ...values.slice(nullGroup),
            ...values.slice(0, nullGroup),
          ];
          expect({
            direction,
            key,
            order: orderedValues(listOrder, key),
          }).toEqual({ direction, key, order: expected });
        }
      }
    );

    it.each(GROUPED_MODES)(
      "sections by %s the same way the tree does",
      async (groupBy) => {
        const ordering = ArtifactSectionOrdering.Vocabulary;
        const [treePage, listPage] = await Promise.all([
          resolveRootSectionPage({
            assigneeId: fixture.assigneeId,
            groupBy,
            ordering,
            organizationId: fixture.organizationId,
            pageIndex: 0,
            pageSize: PARITY_SORT_LIMIT,
            viewerUserId: fixture.viewerUserId,
          }),
          resolveDocumentSectionPage({
            candidateIds: EVERY_DOCUMENT,
            groupBy,
            ordering,
            organizationId: fixture.organizationId,
            pageIndex: 0,
            pageSize: PARITY_SORT_LIMIT,
          }),
        ]);

        expect(treePage.sections.length).toBeGreaterThan(1);
        expect(listPage.sections.map((section) => section.total)).toEqual(
          treePage.sections.map((section) => section.total)
        );
        expect(listPage.sections.map((section) => section.ids)).toEqual(
          treePage.sections.map((section) => section.ids)
        );
        expect(listPage.total).toBe(treePage.total);
        expect(listPage.totalPages).toBe(treePage.totalPages);
      }
    );

    it("bands an assignee-scoped set into the one assignee section, on both reads", async () => {
      const ordering = ArtifactSectionOrdering.Vocabulary;
      const [treePage, listPage] = await Promise.all([
        resolveRootSectionPage({
          assigneeId: fixture.assigneeId,
          groupBy: ArtifactGroupByMode.Assignee,
          ordering,
          organizationId: fixture.organizationId,
          pageIndex: 0,
          pageSize: PARITY_SORT_LIMIT,
          viewerUserId: fixture.viewerUserId,
        }),
        resolveDocumentSectionPage({
          candidateIds: EVERY_DOCUMENT,
          groupBy: ArtifactGroupByMode.Assignee,
          ordering,
          organizationId: fixture.organizationId,
          pageIndex: 0,
          pageSize: PARITY_SORT_LIMIT,
        }),
      ]);

      expect(treePage.sections).toHaveLength(1);
      expect(listPage.sections).toHaveLength(1);
      expect(listPage.sections[0]?.total).toBe(EVERY_DOCUMENT.length);
      expect(treePage.sections[0]?.total).toBe(EVERY_DOCUMENT.length);
      expect(listPage.sections[0]?.ids).toEqual(treePage.sections[0]?.ids);
    });

    it("keeps a whole section together and marks the overflow continued", async () => {
      const ordering = ArtifactSectionOrdering.Vocabulary;
      const read = (pageIndex: number) =>
        resolveDocumentSectionPage({
          candidateIds: EVERY_DOCUMENT,
          groupBy: ArtifactGroupByMode.Status,
          ordering,
          organizationId: fixture.organizationId,
          pageIndex,
          pageSize: 2,
        });

      const first = await read(0);
      expect(first.totalPages).toBeGreaterThan(1);
      expect(first.sections[0]?.continued).toBe(false);
      const spanning = first.sections[0];
      expect(spanning?.total).toBeGreaterThan(spanning?.ids.length ?? 0);

      const second = await read(1);
      expect(second.sections[0]?.continued).toBe(true);
      expect(second.rowsBefore).toBe(first.ids.length);
      expect(new Set([...first.ids, ...second.ids]).size).toBe(
        first.ids.length + second.ids.length
      );
    });

    it("reports the real total for a page past the end of the plan", async () => {
      const page = await resolveDocumentSectionPage({
        candidateIds: EVERY_DOCUMENT,
        groupBy: ArtifactGroupByMode.Status,
        ordering: ArtifactSectionOrdering.Vocabulary,
        organizationId: fixture.organizationId,
        pageIndex: 99,
        pageSize: 2,
      });

      expect(page.ids).toEqual([]);
      expect(page.sections).toEqual([]);
      expect(page.total).toBe(EVERY_DOCUMENT.length);
      expect(page.totalPages).toBeGreaterThan(1);
    });

    it("pages a sorted read without serving a row twice or skipping one", async () => {
      const sort = {
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Type,
      };
      const pageSize = 4;

      const [first, second] = await Promise.all([
        listSortedIds(sort, { limit: pageSize, offset: 0 }),
        listSortedIds(sort, { limit: pageSize, offset: pageSize }),
      ]);

      expect(first).toHaveLength(pageSize);
      expect(second).toHaveLength(pageSize);
      expect(new Set([...first, ...second]).size).toBe(pageSize * 2);
      expect([...first, ...second]).toEqual(
        (await listSortedIds(sort)).slice(0, pageSize * 2)
      );
    });

    it("differs on artifact TYPE, an accepted divergence that is not a facet", async () => {
      const scope = await seedTypeDivergenceFixture();
      const [tree, list] = await Promise.all([
        treeIds({}, scope),
        listIds({}, scope),
      ]);

      expect({ list, tree }).toEqual({
        list: [scope.documentId],
        tree: [scope.deploymentId, scope.documentId].sort(),
      });
    });
  }
);

async function seedTypeDivergenceFixture(): Promise<
  Fixture & { documentId: string; deploymentId: string }
> {
  const organizationId = await organizations.create();
  const assignee = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, assignee.id, {
    name: "Type Divergence",
  });
  const seed = (type: ArtifactType) =>
    withDb((db) =>
      db.artifact.create({
        data: {
          name: `divergence-${type}`,
          slug: generateSlug(),
          type,
          subtype: ArtifactSubtype.ISSUE,
          status: IssueStatus.Todo,
          organizationId,
          createdById: assignee.id,
          assigneeId: assignee.id,
          projectId,
        },
        select: { id: true },
      })
    );
  const document = await seed(ArtifactType.DOCUMENT);
  const deployment = await seed(ArtifactType.DEPLOYMENT);
  return {
    assigneeId: assignee.id,
    deploymentId: deployment.id,
    documentId: document.id,
    onlyTagId: "",
    organizationId,
    sharedTagId: "",
    viewerUserId: assignee.id,
  };
}
