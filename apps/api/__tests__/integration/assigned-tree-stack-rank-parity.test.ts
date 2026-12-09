import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  compareStackRankKeys,
  STACK_RANK_ORDER_BY_SQL,
} from "@/app/artifacts/artifact-tree-shared";
import { generateSlug } from "@/app/documents/document-utils";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const organizations = createCommittedTestOrganizationTracker();

const TIE = new Date("2026-06-01T12:00:00.000Z");
const EARLIER = new Date("2026-05-01T12:00:00.000Z");
const LATER = new Date("2026-07-01T12:00:00.000Z");

const TIEBREAK_IDS = [
  "aaaa0000-0000-7000-8000-00000000000f",
  "aaaa0000-0000-7000-8000-0000000000a0",
  "aaaa0000-0000-7000-8000-000000000009",
  "aaaa0000-0000-7000-8000-000000000000",
] as const;

type Seeded = { organizationId: string; ids: string[] };

async function seedFixture(): Promise<Seeded> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);

  const rows: Array<{
    id?: string;
    sortOrder: number | null;
    createdAt: Date;
    status: string;
    type: ArtifactType;
  }> = [
    {
      sortOrder: 1000,
      createdAt: EARLIER,
      status: DocumentStatus.Draft,
      type: ArtifactType.DOCUMENT,
    },
    {
      sortOrder: 1000,
      createdAt: LATER,
      status: IssueStatus.Todo,
      type: ArtifactType.DOCUMENT,
    },
    {
      sortOrder: 0,
      createdAt: TIE,
      status: DocumentStatus.Approved,
      type: ArtifactType.DOCUMENT,
    },
    {
      sortOrder: null,
      createdAt: LATER,
      status: IssueStatus.InProgress,
      type: ArtifactType.DOCUMENT,
    },
    {
      sortOrder: null,
      createdAt: EARLIER,
      status: IssueStatus.Canceled,
      type: ArtifactType.DOCUMENT,
    },
    {
      sortOrder: 500,
      createdAt: TIE,
      status: "merged",
      type: ArtifactType.DOCUMENT,
    },
  ];
  for (const id of TIEBREAK_IDS) {
    rows.push({
      id,
      sortOrder: 2000,
      createdAt: TIE,
      status: DocumentStatus.Draft,
      type: ArtifactType.DOCUMENT,
    });
  }

  const ids: string[] = [];
  for (const row of rows) {
    const created = await withDb((db) =>
      db.artifact.create({
        data: {
          ...(row.id ? { id: row.id } : {}),
          name: `rank-${row.sortOrder ?? "null"}-${row.createdAt.toISOString()}`,
          slug: generateSlug(),
          type: row.type,
          subtype:
            row.type === ArtifactType.DOCUMENT ? ArtifactSubtype.PRD : null,
          status: row.status,
          organizationId,
          createdById: user.id,
          projectId,
          sortOrder: row.sortOrder,
          createdAt: row.createdAt,
        },
        select: { id: true },
      })
    );
    ids.push(created.id);
  }
  return { organizationId, ids };
}

function readSqlOrder(organizationId: string): Promise<string[]> {
  return withDb(async (db) => {
    const rows = await db.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`
        SELECT a.id
        FROM artifacts a
        WHERE a.organization_id = ${organizationId}::uuid
        ORDER BY ${STACK_RANK_ORDER_BY_SQL}
      `
    );
    return rows.map((row) => row.id);
  });
}

function readComparatorOrder(organizationId: string): Promise<string[]> {
  return withDb(async (db) => {
    const rows = await db.artifact.findMany({
      where: { organizationId },
      select: { id: true, sortOrder: true, createdAt: true },
    });
    const seeded = [...rows].sort((left, right) =>
      right.id.localeCompare(left.id)
    );
    return [...seeded]
      .sort((left, right) => compareStackRankKeys(left, right))
      .map((row) => row.id);
  });
}

describe.skipIf(!hasDatabase)(
  "assigned-tree stack rank: SQL and comparator parity (Postgres)",
  () => {
    afterEach(async () => {
      await organizations.cleanup();
    });

    it("orders a fixture of ranked, unranked, tied and mixed-status rows identically", async () => {
      const { organizationId, ids } = await seedFixture();

      const [sqlOrder, comparatorOrder] = await Promise.all([
        readSqlOrder(organizationId),
        readComparatorOrder(organizationId),
      ]);

      expect(sqlOrder).toHaveLength(ids.length);
      expect(sqlOrder).toEqual(comparatorOrder);
    });

    it("places every unranked row after every ranked one, on both sides", async () => {
      const { organizationId } = await seedFixture();

      const [sqlOrder, comparatorOrder] = await Promise.all([
        readSqlOrder(organizationId),
        readComparatorOrder(organizationId),
      ]);
      const unranked = await withDb((db) =>
        db.artifact.findMany({
          where: { organizationId, sortOrder: null },
          select: { id: true },
        })
      );
      const unrankedIds = new Set(unranked.map((row) => row.id));

      for (const order of [sqlOrder, comparatorOrder]) {
        const firstUnranked = order.findIndex((id) => unrankedIds.has(id));
        const lastRanked = order.reduce(
          (last, id, index) => (unrankedIds.has(id) ? last : index),
          -1
        );
        expect(firstUnranked).toBeGreaterThan(lastRanked);
      }
    });

    it("STATES all three sort keys, because a passing row order cannot prove it", () => {
      const text = STACK_RANK_ORDER_BY_SQL.sql;

      expect(text).toContain("a.sort_order ASC NULLS LAST");
      expect(text).toContain("a.created_at DESC");
      expect(text).toContain("a.id ASC");
    });

    it("breaks a rank-and-instant tie on the id, byte order agreeing with localeCompare", async () => {
      const { organizationId } = await seedFixture();

      const [sqlOrder, comparatorOrder] = await Promise.all([
        readSqlOrder(organizationId),
        readComparatorOrder(organizationId),
      ]);

      const tiebreakSet = new Set<string>(TIEBREAK_IDS);
      const sqlTiebreak = sqlOrder.filter((id) => tiebreakSet.has(id));
      const comparatorTiebreak = comparatorOrder.filter((id) =>
        tiebreakSet.has(id)
      );

      expect(sqlTiebreak).toEqual([
        "aaaa0000-0000-7000-8000-000000000000",
        "aaaa0000-0000-7000-8000-000000000009",
        "aaaa0000-0000-7000-8000-00000000000f",
        "aaaa0000-0000-7000-8000-0000000000a0",
      ]);
      expect(comparatorTiebreak).toEqual(sqlTiebreak);
    });
  }
);
