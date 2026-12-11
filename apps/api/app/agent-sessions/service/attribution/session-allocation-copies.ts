import { withDb } from "@repo/database";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";

export const ForeignOrganizationSession = {
  Record: "foreign_organization_writer",
  CopyPointer: "foreign_organization_copy_pointer",
} as const;
export type ForeignOrganizationSession =
  (typeof ForeignOrganizationSession)[keyof typeof ForeignOrganizationSession];

export class ForeignOrganizationSessionError extends Error {
  readonly reason: ForeignOrganizationSession;
  readonly count: number;

  constructor(reason: ForeignOrganizationSession, count: number) {
    super("Session evidence names a record in another organization");
    this.name = "ForeignOrganizationSessionError";
    this.reason = reason;
    this.count = count;
  }
}

export async function logicalSessionCopies(
  organizationId: string,
  sessionIds: readonly string[]
): Promise<Map<string, string[]>> {
  if (sessionIds.length === 0) {
    return new Map();
  }
  const own = await readInIdChunks([...new Set(sessionIds)], (chunk) =>
    withDb((db) =>
      db.sessionDetail.findMany({
        where: {
          artifactId: { in: chunk },
          artifact: { organizationId },
        },
        select: COPY_IDENTITY_SELECT,
      })
    )
  );
  await assertNoForeignOrganizationRecords(organizationId, sessionIds, own);
  const owned = own.filter((row) => row.artifact.createdById);
  const ownedKeys = new Set(owned.map(copyKey));
  const candidates = await readInIdChunks(
    [...new Set(owned.map((row) => row.externalSessionId))],
    (chunk) =>
      withDb((db) =>
        db.sessionDetail.findMany({
          where: {
            externalSessionId: { in: chunk },
            artifact: { organizationId },
          },
          select: COPY_IDENTITY_SELECT,
        })
      )
  );
  const byIdentity = new Map<string, string[]>();
  for (const row of candidates) {
    const key = copyKey(row);
    if (row.artifact.createdById && ownedKeys.has(key)) {
      byIdentity.set(key, [...(byIdentity.get(key) ?? []), row.artifactId]);
    }
  }
  const ownedById = new Map(owned.map((row) => [row.artifactId, row]));
  return new Map(
    sessionIds.map((sessionId) => {
      const row = ownedById.get(sessionId);
      const copies = row ? (byIdentity.get(copyKey(row)) ?? []) : [];
      return [sessionId, [...new Set([sessionId, ...copies])]];
    })
  );
}

const COPY_IDENTITY_SELECT = {
  artifactId: true,
  canonicalCopyId: true,
  harness: true,
  externalSessionId: true,
  artifact: { select: { createdById: true } },
} as const;

function copyKey(row: {
  harness: string;
  externalSessionId: string;
  artifact: { createdById: string | null };
}): string {
  return JSON.stringify([
    row.artifact.createdById,
    row.harness,
    row.externalSessionId,
  ]);
}

async function assertNoForeignOrganizationRecords(
  organizationId: string,
  sessionIds: readonly string[],
  own: readonly { artifactId: string; canonicalCopyId: string | null }[]
): Promise<void> {
  const ownIds = new Set(own.map((row) => row.artifactId));
  const missing = [...new Set(sessionIds)].filter((id) => !ownIds.has(id));
  const foreignRecords = await readForeignSessions(
    organizationId,
    missing,
    "artifactId"
  );
  if (foreignRecords.length > 0) {
    throw new ForeignOrganizationSessionError(
      ForeignOrganizationSession.Record,
      foreignRecords.length
    );
  }
  const pointed = own.flatMap((row) =>
    row.canonicalCopyId ? [row.canonicalCopyId] : []
  );
  const crossing = [
    ...(await readForeignSessions(organizationId, pointed, "artifactId")),
    ...(await readForeignSessions(
      organizationId,
      [...ownIds],
      "canonicalCopyId"
    )),
  ];
  if (crossing.length > 0) {
    throw new ForeignOrganizationSessionError(
      ForeignOrganizationSession.CopyPointer,
      crossing.length
    );
  }
}

function readForeignSessions(
  organizationId: string,
  ids: readonly string[],
  column: "artifactId" | "canonicalCopyId"
) {
  return readInIdChunks([...new Set(ids)], (chunk) =>
    withDb((db) =>
      db.sessionDetail.findMany({
        where: {
          organizationId: { not: organizationId },
          ...(column === "artifactId"
            ? { artifactId: { in: chunk } }
            : { canonicalCopyId: { in: chunk } }),
        },
        select: { artifactId: true },
      })
    )
  );
}
