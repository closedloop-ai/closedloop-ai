import { normalizeArtifactSubtype } from "@repo/api/src/types/artifact";
import { artifactStatusLabelRankOrNull } from "@repo/api/src/types/artifact-status-label-order";
import { toDisplayedArtifactStatus } from "@repo/api/src/types/artifact-status-mapping";
import {
  ASSIGNED_TREE_SORT_KEYS,
  type AssignedTreeSort,
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
  type AssignedTreeSortValues,
  compareAssignedTreeSortValues,
} from "@repo/api/src/types/assigned-tree-sort";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import {
  LIST_QUERY_TEXT_COLLATION,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import { mentionMatchDisplayName } from "@repo/collaboration/shared/mention-matching";
import { ArtifactSubtype, ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { compareStackRankKeys } from "@/app/artifacts/artifact-tree-shared";
import {
  assignedTreeRootOrderBySql,
  assignedTreeRootSortJoinSql,
} from "@/app/artifacts/assigned-tree-root-sort";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const organizations = createCommittedTestOrganizationTracker();

const SHARED_RANK = 1000;
const SHARED_CREATED_AT = new Date("2026-06-01T12:00:00.000Z");

const EARLIER_UPDATE = new Date("2026-05-01T12:00:00.000Z");
const LATER_UPDATE = new Date("2026-07-01T12:00:00.000Z");

const NFC_TITLE = "café";
const NFD_TITLE = "café";

type SeedRow = {
  name: string;
  subtype: ArtifactSubtype;
  slug: string | null;
  updatedAt: Date;
  assignee: "named" | "emailOnly" | "none";
  status: string;
  priority: Priority | null;
};

const SEED_ROWS: readonly SeedRow[] = [
  {
    assignee: "named",
    name: "apple",
    priority: Priority.High,
    status: DocumentStatus.Draft,
    slug: "ISS-9",
    subtype: ArtifactSubtype.PRD,
    updatedAt: LATER_UPDATE,
  },
  {
    assignee: "none",
    name: "Apple",
    priority: Priority.Low,
    status: IssueStatus.Todo,
    slug: "ISS-10",
    subtype: ArtifactSubtype.FEATURE,
    updatedAt: EARLIER_UPDATE,
  },
  {
    assignee: "emailOnly",
    name: "Äpple",
    priority: null,
    status: DocumentStatus.InReview,
    slug: "ISS-100",
    subtype: ArtifactSubtype.IMPLEMENTATION_PLAN,
    updatedAt: SHARED_CREATED_AT,
  },
  {
    assignee: "named",
    name: "_leading",
    priority: Priority.Urgent,
    status: DocumentStatus.Approved,
    slug: "PRD-2",
    subtype: ArtifactSubtype.TEMPLATE,
    updatedAt: LATER_UPDATE,
  },
  {
    assignee: "none",
    name: "10th",
    priority: Priority.Medium,
    status: DocumentStatus.Executed,
    slug: null,
    subtype: ArtifactSubtype.DOC,
    updatedAt: EARLIER_UPDATE,
  },
  {
    assignee: "emailOnly",
    name: "2nd",
    priority: null,
    status: DocumentStatus.Obsolete,
    slug: "",
    subtype: ArtifactSubtype.PRD,
    updatedAt: SHARED_CREATED_AT,
  },
  {
    assignee: "named",
    name: "zebra",
    priority: Priority.High,
    status: IssueStatus.Done,
    slug: "ISS-3",
    subtype: ArtifactSubtype.ISSUE,
    updatedAt: LATER_UPDATE,
  },
  {
    assignee: "named",
    name: NFC_TITLE,
    priority: Priority.Low,
    status: IssueStatus.InProgress,
    slug: "PRD-3",
    subtype: ArtifactSubtype.PRD,
    updatedAt: LATER_UPDATE,
  },
  {
    assignee: "named",
    name: NFD_TITLE,
    priority: Priority.Low,
    status: IssueStatus.InProgress,
    slug: "PRD-4",
    subtype: ArtifactSubtype.TEMPLATE,
    updatedAt: EARLIER_UPDATE,
  },
];

type SeededRow = {
  id: string;
  name: string;
  subtype: ArtifactSubtype;
  slug: string | null;
  updatedAt: Date;
  assigneeDisplayName: string | null;
  status: string;
  priority: Priority | null;
};

type Seeded = { organizationId: string; rows: SeededRow[] };

async function seedFixture(): Promise<Seeded> {
  const organizationId = await organizations.create();
  const author = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, author.id);
  const named = await createTestUser(organizationId, {
    firstName: "Zoe",
    lastName: "Adams",
  });
  const emailOnly = await createTestUser(organizationId, {
    firstName: null,
    lastName: null,
  });

  const assigneeOf = (kind: SeedRow["assignee"]) => {
    if (kind === "named") {
      return named;
    }
    if (kind === "emailOnly") {
      return emailOnly;
    }
    return null;
  };

  const rows: SeededRow[] = [];
  for (const row of SEED_ROWS) {
    const assignee = assigneeOf(row.assignee);
    const created = await withDb((db) =>
      db.artifact.create({
        data: {
          assigneeId: assignee?.id ?? null,
          createdAt: SHARED_CREATED_AT,
          createdById: author.id,
          name: row.name,
          organizationId,
          projectId,
          slug: row.slug,
          sortOrder: SHARED_RANK,
          priority: row.priority,
          status: row.status,
          subtype: row.subtype,
          type: ArtifactType.DOCUMENT,
          updatedAt: row.updatedAt,
        },
        select: { id: true },
      })
    );
    rows.push({
      assigneeDisplayName:
        assignee === null
          ? null
          : displayName(assignee.firstName, assignee.lastName, assignee.email),
      id: created.id,
      name: row.name,
      priority: row.priority,
      status: row.status,
      slug: row.slug,
      subtype: row.subtype,
      updatedAt: row.updatedAt,
    });
  }
  return { organizationId, rows };
}

function displayName(
  firstName: string | null,
  lastName: string | null,
  email: string
): string {
  return mentionMatchDisplayName({ email, firstName, lastName });
}

function readSqlOrder(
  organizationId: string,
  sort: AssignedTreeSort,
  assigneeGrouped = false
): Promise<string[]> {
  return withDb(async (db) => {
    const rows = await db.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`
        SELECT a.id
        FROM artifacts a
        ${assignedTreeRootSortJoinSql(sort, assigneeGrouped)}
        WHERE a.organization_id = ${organizationId}::uuid
        ORDER BY ${assignedTreeRootOrderBySql(sort)}
      `
    );
    return rows.map((row) => row.id);
  });
}

function comparatorOrder(rows: SeededRow[], sort: AssignedTreeSort): string[] {
  const seeded = [...rows].sort((left, right) =>
    right.id.localeCompare(left.id)
  );
  return seeded
    .sort((left, right) => {
      const byColumn = compareAssignedTreeSortValues(
        sortValuesOf(left),
        sortValuesOf(right),
        sort
      );
      if (byColumn !== 0) {
        return byColumn;
      }
      return compareStackRankKeys(
        { createdAt: SHARED_CREATED_AT, id: left.id, sortOrder: SHARED_RANK },
        { createdAt: SHARED_CREATED_AT, id: right.id, sortOrder: SHARED_RANK }
      );
    })
    .map((row) => row.id);
}

function sortValuesOf(row: SeededRow): AssignedTreeSortValues {
  return {
    assigneeDisplayName: row.assigneeDisplayName,
    priority: row.priority,
    slug: row.slug,
    statusLabelRank: artifactStatusLabelRankOrNull(
      toDisplayedArtifactStatus(row.subtype, row.status)
    ),
    title: row.name,
    type: normalizeArtifactSubtype(row.subtype),
    updatedAt: row.updatedAt,
  };
}

async function seedRankFixture(): Promise<{
  organizationId: string;
  byName: Map<string, string>;
}> {
  const organizationId = await organizations.create();
  const author = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, author.id);
  const rows: ReadonlyArray<{
    name: string;
    subtype: ArtifactSubtype;
    status: string;
    priority: Priority | null;
  }> = [
    {
      name: "urgent-todo",
      priority: Priority.Urgent,
      status: IssueStatus.Todo,
      subtype: ArtifactSubtype.ISSUE,
    },
    {
      name: "low-done",
      priority: Priority.Low,
      status: IssueStatus.Done,
      subtype: ArtifactSubtype.ISSUE,
    },
    {
      name: "high-draft",
      priority: Priority.High,
      status: DocumentStatus.Draft,
      subtype: ArtifactSubtype.PRD,
    },
    {
      name: "unset-review",
      priority: null,
      status: DocumentStatus.InReview,
      subtype: ArtifactSubtype.PRD,
    },
    {
      name: "off-vocabulary",
      priority: Priority.Medium,
      status: "LEGACY_STATE",
      subtype: ArtifactSubtype.FEATURE,
    },
  ];
  const byName = new Map<string, string>();
  for (const row of rows) {
    const created = await withDb((db) =>
      db.artifact.create({
        data: {
          createdById: author.id,
          name: row.name,
          organizationId,
          priority: row.priority,
          projectId,
          slug: null,
          sortOrder: SHARED_RANK,
          status: row.status,
          subtype: row.subtype,
          type: ArtifactType.DOCUMENT,
        },
        select: { id: true },
      })
    );
    byName.set(row.name, created.id);
  }
  return { byName, organizationId };
}

async function rankOrder(
  fixture: { organizationId: string; byName: Map<string, string> },
  sort: AssignedTreeSort
): Promise<string[]> {
  const idToName = new Map(
    [...fixture.byName].map(([name, id]) => [id, name] as const)
  );
  const ids = await readSqlOrder(fixture.organizationId, sort);
  return ids.map((id) => idToName.get(id) ?? id);
}

const EVERY_DIRECTION = Object.values(AssignedTreeSortDirection);

describe.skipIf(!hasDatabase)(
  "assigned-tree root sort: SQL and comparator parity (Postgres)",
  () => {
    afterEach(async () => {
      await organizations.cleanup();
    });

    it("has the natural collation the slug key names", async () => {
      const rows = await withDb((db) =>
        db.$queryRaw<Array<{ provider: string; deterministic: boolean }>>(
          Prisma.sql`
            SELECT collprovider::text AS provider,
                   collisdeterministic AS deterministic
            FROM pg_collation
            WHERE collname = ${
              LIST_QUERY_TEXT_COLLATION[ListQueryTextOrdering.Natural]
            }
          `
        )
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]?.provider).toBe("i");
      expect(rows[0]?.deterministic).toBe(true);
    });

    it("orders every column, in both directions, identically on both mirrors", async () => {
      const { organizationId, rows } = await seedFixture();

      for (const key of ASSIGNED_TREE_SORT_KEYS) {
        for (const direction of EVERY_DIRECTION) {
          const sort: AssignedTreeSort = { direction, key };
          const sqlOrder = await readSqlOrder(organizationId, sort);

          expect(sqlOrder).toHaveLength(rows.length);
          expect({ direction, key, order: sqlOrder }).toEqual({
            direction,
            key,
            order: comparatorOrder(rows, sort),
          });
        }
      }
    });

    it("ranks a slug's digit run as a magnitude on BOTH mirrors", async () => {
      const { organizationId, rows } = await seedFixture();
      const sort: AssignedTreeSort = {
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Slug,
      };
      const byId = new Map(rows.map((row) => [row.id, row]));
      const slugsOf = (order: string[]) =>
        order
          .map((id) => byId.get(id)?.slug)
          .filter((slug): slug is string => Boolean(slug));

      const sqlOrder = await readSqlOrder(organizationId, sort);

      for (const order of [sqlOrder, comparatorOrder(rows, sort)]) {
        expect(slugsOf(order)).toEqual([
          "ISS-3",
          "ISS-9",
          "ISS-10",
          "ISS-100",
          "PRD-2",
          "PRD-3",
          "PRD-4",
        ]);
      }
    });

    it("sends an absent slug last ASCENDING and first DESCENDING, on both mirrors", async () => {
      const { organizationId, rows } = await seedFixture();
      const absent = new Set(
        rows.filter((row) => !row.slug).map((row) => row.id)
      );
      expect(absent.size).toBe(2);

      for (const direction of EVERY_DIRECTION) {
        const sort: AssignedTreeSort = {
          direction,
          key: AssignedTreeSortKey.Slug,
        };
        const sqlOrder = await readSqlOrder(organizationId, sort);

        for (const order of [sqlOrder, comparatorOrder(rows, sort)]) {
          const positions = order
            .map((id, index) => ({ absent: absent.has(id), index }))
            .filter((entry) => entry.absent)
            .map((entry) => entry.index);

          expect(positions).toEqual(
            direction === AssignedTreeSortDirection.Asc
              ? [order.length - 2, order.length - 1]
              : [0, 1]
          );
        }
      }
    });

    it("sends an unassigned root the same way the slug column sends an absent one", async () => {
      const { organizationId, rows } = await seedFixture();
      const unassigned = new Set(
        rows
          .filter((row) => row.assigneeDisplayName === null)
          .map((row) => row.id)
      );
      expect(unassigned.size).toBe(2);

      const sqlOrder = await readSqlOrder(organizationId, {
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Assignee,
      });

      expect(sqlOrder.slice(-2).every((id) => unassigned.has(id))).toBe(true);
    });

    it("ranks a cross-org assignee as unassigned, on the grouped and ungrouped joins alike", async () => {
      const organizationId = await organizations.create();
      const author = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, author.id);
      const sameOrg = await createTestUser(organizationId, {
        firstName: "Zoe",
        lastName: "Zebra",
      });
      const foreign = await createTestUser(await organizations.create(), {
        firstName: "Aaa",
        lastName: "Aaa",
      });

      const seed = async (assigneeId: string, name: string) => {
        const created = await withDb((db) =>
          db.artifact.create({
            data: {
              assigneeId,
              createdAt: SHARED_CREATED_AT,
              createdById: author.id,
              name,
              organizationId,
              projectId,
              sortOrder: SHARED_RANK,
              status: IssueStatus.Todo,
              subtype: ArtifactSubtype.FEATURE,
              type: ArtifactType.DOCUMENT,
              updatedAt: SHARED_CREATED_AT,
            },
            select: { id: true },
          })
        );
        return created.id;
      };
      const crossOrgRoot = await seed(foreign.id, "cross-org-assignee");
      const sameOrgRoot = await seed(sameOrg.id, "same-org-assignee");

      const sort: AssignedTreeSort = {
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Assignee,
      };

      for (const assigneeGrouped of [false, true]) {
        expect({
          assigneeGrouped,
          order: await readSqlOrder(organizationId, sort, assigneeGrouped),
        }).toEqual({ assigneeGrouped, order: [sameOrgRoot, crossOrgRoot] });
      }
    });

    it("leaves two canonically equivalent titles in stack-rank order, both directions, on both mirrors", async () => {
      const { organizationId, rows } = await seedFixture();
      const pair = rows.filter(
        (row) => row.name === NFC_TITLE || row.name === NFD_TITLE
      );
      expect(pair).toHaveLength(2);
      const stackRankKeyOf = (id: string) => ({
        createdAt: SHARED_CREATED_AT,
        id,
        sortOrder: SHARED_RANK,
      });
      const expected = [...pair]
        .sort((left, right) =>
          compareStackRankKeys(
            stackRankKeyOf(left.id),
            stackRankKeyOf(right.id)
          )
        )
        .map((row) => row.id);

      for (const direction of EVERY_DIRECTION) {
        const sort: AssignedTreeSort = {
          direction,
          key: AssignedTreeSortKey.Title,
        };
        const sqlOrder = await readSqlOrder(organizationId, sort);
        const ids = new Set(expected);

        for (const order of [sqlOrder, comparatorOrder(rows, sort)]) {
          expect(order.filter((id) => ids.has(id))).toEqual(expected);
        }
      }
    });

    it("ranks priority URGENT-FIRST ascending, which INVERTS this app's own ordinal", async () => {
      const fixture = await seedRankFixture();

      const ascending = await rankOrder(fixture, {
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Priority,
      });

      expect(ascending).toEqual([
        "urgent-todo",
        "high-draft",
        "off-vocabulary",
        "low-done",
        "unset-review",
      ]);
    });

    it("parks an unset priority last DESCENDING too, never flipping it to the top", async () => {
      const fixture = await seedRankFixture();

      const descending = await rankOrder(fixture, {
        direction: AssignedTreeSortDirection.Desc,
        key: AssignedTreeSortKey.Priority,
      });

      expect(descending.at(-1)).toBe("unset-review");
      expect(descending.at(0)).toBe("low-done");
    });

    it("ranks status by the visible label, A to Z and Z to A, unknown last both ways", async () => {
      const fixture = await seedRankFixture();

      const ascending = await rankOrder(fixture, {
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Status,
      });
      const descending = await rankOrder(fixture, {
        direction: AssignedTreeSortDirection.Desc,
        key: AssignedTreeSortKey.Status,
      });

      expect(ascending).toEqual([
        "low-done",
        "high-draft",
        "unset-review",
        "urgent-todo",
        "off-vocabulary",
      ]);
      expect(descending).toEqual([
        "urgent-todo",
        "unset-review",
        "high-draft",
        "low-done",
        "off-vocabulary",
      ]);
    });

    it("ranks the ISSUE alias as the document type it normalizes to", async () => {
      const { organizationId, rows } = await seedFixture();
      const aliasRow = rows.find(
        (row) => row.subtype === ArtifactSubtype.ISSUE
      );
      const featureRow = rows.find(
        (row) => row.subtype === ArtifactSubtype.FEATURE
      );
      expect(aliasRow && featureRow).toBeTruthy();

      const sqlOrder = await readSqlOrder(organizationId, {
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Type,
      });
      const aliasIndex = sqlOrder.indexOf(aliasRow?.id ?? "");
      const featureIndex = sqlOrder.indexOf(featureRow?.id ?? "");

      expect(Math.abs(aliasIndex - featureIndex)).toBe(1);
    });
  }
);
