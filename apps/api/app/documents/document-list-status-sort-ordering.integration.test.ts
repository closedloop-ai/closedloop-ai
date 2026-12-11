import { ArtifactType } from "@repo/api/src/types/artifact";
import { artifactStatusLabelRankOrNull } from "@repo/api/src/types/artifact-status-label-order";
import { toDisplayedArtifactStatus } from "@repo/api/src/types/artifact-status-mapping";
import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import {
  type ArtifactStatus,
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { createTestOrganization } from "@/__tests__/utils/db-helpers";
import { artifactSortTermsSql } from "@/lib/artifact-sort-key-sql";
import { documentListRead } from "./document-list-read";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const DAY_MS = 86_400_000;

describeIfDb("legacy document list status sort by visible label", () => {
  it("orders the status sort as the label terms do, in both directions", async () => {
    const { organizationId } = await seedEveryStatus();

    for (const direction of Object.values(AssignedTreeSortDirection)) {
      expect(
        await legacyStatusOrder(organizationId, direction),
        direction
      ).toEqual(await oracleOrder(organizationId, direction));
    }
  });

  it("ranks ascending A to Z and descending Z to A by the displayed label", async () => {
    const { organizationId, rankById } = await seedEveryStatus();

    const ascending = (
      await legacyStatusOrder(organizationId, AssignedTreeSortDirection.Asc)
    ).map((id) => rankById.get(id) ?? Number.NaN);
    const descending = (
      await legacyStatusOrder(organizationId, AssignedTreeSortDirection.Desc)
    ).map((id) => rankById.get(id) ?? Number.NaN);

    expect(ascending).toEqual([...ascending].sort((a, b) => a - b));
    expect(descending).toEqual([...descending].sort((a, b) => b - a));
    expect(new Set(ascending).size).toBeGreaterThan(1);
  });
});

async function legacyStatusOrder(
  organizationId: string,
  direction: AssignedTreeSortDirection
): Promise<string[]> {
  const documents = await documentListRead.findAllDocuments({
    organizationId,
    sort: { key: AssignedTreeSortKey.Status, direction },
  });
  return documents.map((document) => document.id);
}

async function oracleOrder(
  organizationId: string,
  direction: AssignedTreeSortDirection
): Promise<string[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT a.id FROM artifacts a
      WHERE a.organization_id = ${organizationId}::uuid
      ORDER BY ${artifactSortTermsSql(AssignedTreeSortKey.Status, direction)},
        a.created_at DESC, a.id DESC`)
  );
  return rows.map((row) => row.id);
}

async function seedEveryStatus(): Promise<{
  organizationId: string;
  rankById: Map<string, number>;
}> {
  const organizationId = await createTestOrganization();
  const seeds: { subtype: DocumentType; status: ArtifactStatus }[] = [
    ...Object.values(IssueStatus).map((status) => ({
      subtype: DocumentType.Feature,
      status,
    })),
    ...Object.values(DocumentStatus).map((status) => ({
      subtype: DocumentType.Prd,
      status,
    })),
  ];
  const base = Date.UTC(2026, 0, 1);
  const created = await withDb((db) =>
    db.artifact.createManyAndReturn({
      data: seeds.map((seed, index) => ({
        organizationId,
        type: ArtifactType.Document,
        subtype: seed.subtype,
        status: seed.status,
        name: `${seed.subtype} ${seed.status}`,
        createdAt: new Date(base + index * DAY_MS),
      })),
      select: { id: true, status: true, subtype: true },
    })
  );
  const rankById = new Map(
    created.map((row) => [
      row.id,
      artifactStatusLabelRankOrNull(
        toDisplayedArtifactStatus(row.subtype, row.status)
      ) ?? Number.POSITIVE_INFINITY,
    ])
  );
  return { organizationId, rankById };
}
