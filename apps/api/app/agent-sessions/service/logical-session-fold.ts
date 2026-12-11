import { withDb } from "@repo/database";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";

export function canonicalSessionIdOf(row: {
  artifactId: string;
  canonicalCopyId: string | null;
}): string {
  return row.canonicalCopyId ?? row.artifactId;
}

export async function readCanonicalSessionIdById(
  organizationId: string,
  sessionIds: readonly string[]
): Promise<Map<string, string>> {
  const ids = [...new Set(sessionIds)];
  const byId = new Map(ids.map((id) => [id, id]));
  if (ids.length === 0) {
    return byId;
  }
  const rows = await readInIdChunks(ids, (chunk) =>
    withDb((db) =>
      db.sessionDetail.findMany({
        where: {
          artifactId: { in: chunk },
          canonicalCopyId: { not: null },
          organizationId,
        },
        select: { artifactId: true, canonicalCopyId: true },
      })
    )
  );
  for (const row of rows) {
    byId.set(row.artifactId, canonicalSessionIdOf(row));
  }
  return byId;
}

export async function foldToCanonicalSessionIds(
  organizationId: string,
  sessionIds: readonly string[]
): Promise<string[]> {
  const canonicalById = await readCanonicalSessionIdById(
    organizationId,
    sessionIds
  );
  return [...new Set(sessionIds.map((id) => canonicalById.get(id) ?? id))];
}

export async function foldRowsToLogicalSessions<
  T extends { sessionArtifactId: string },
>(organizationId: string, rows: readonly T[]): Promise<T[]> {
  const canonicalById = await readCanonicalSessionIdById(
    organizationId,
    rows.map((row) => row.sessionArtifactId)
  );
  return rows.map((row) => ({
    ...row,
    sessionArtifactId:
      canonicalById.get(row.sessionArtifactId) ?? row.sessionArtifactId,
  }));
}

export async function expandToLogicalSessionCopyIds(
  organizationId: string,
  sessionIds: readonly string[]
): Promise<string[]> {
  const canonicalIds = await foldToCanonicalSessionIds(
    organizationId,
    sessionIds
  );
  if (canonicalIds.length === 0) {
    return [];
  }
  const copies = await readInIdChunks(canonicalIds, (chunk) =>
    withDb((db) =>
      db.sessionDetail.findMany({
        where: { canonicalCopyId: { in: chunk }, organizationId },
        select: { artifactId: true },
      })
    )
  );
  return [
    ...new Set([
      ...sessionIds,
      ...canonicalIds,
      ...copies.map((copy) => copy.artifactId),
    ]),
  ];
}

export async function readOrgSessionCopyCanonicalIds(
  organizationId: string
): Promise<Map<string, string>> {
  const rows = await withDb((db) =>
    db.sessionDetail.findMany({
      where: { canonicalCopyId: { not: null }, organizationId },
      select: { artifactId: true, canonicalCopyId: true },
    })
  );
  return new Map(
    rows.map((row) => [row.artifactId, canonicalSessionIdOf(row)])
  );
}
