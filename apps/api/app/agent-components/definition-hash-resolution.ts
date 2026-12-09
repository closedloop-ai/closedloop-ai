import "server-only";

import type { withDb } from "@repo/database";

export async function resolveDefinitionHashes(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  definitionVersionIds: readonly (string | null)[]
): Promise<Map<string, string>> {
  const ids = Array.from(
    new Set(definitionVersionIds.filter((id): id is string => id != null))
  );
  const byId = new Map<string, string>();
  if (ids.length === 0) {
    return byId;
  }
  for (const idChunk of chunkIds(ids)) {
    const versions = await db.definitionVersion.findMany({
      where: { organizationId, id: { in: idChunk } },
      select: { id: true, definitionHash: true },
    });
    for (const v of versions) {
      byId.set(v.id, v.definitionHash);
    }
  }
  return byId;
}

export async function resolveInventoryDefinitionHashes(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  identities: readonly {
    componentKind: string;
    componentKey: string | null;
    contentHash: string | null;
  }[]
): Promise<InventoryDefinitionHashes> {
  const hashSet = new Set<string>();
  const kindSet = new Set<string>();
  for (const identity of identities) {
    if (identity.contentHash == null) {
      continue;
    }
    hashSet.add(identity.contentHash);
    kindSet.add(identity.componentKind);
  }
  const hashes = Array.from(hashSet);
  const kinds = Array.from(kindSet);
  const byIdentity = new Map<string, string>();
  const byUsageScopeHash = new Map<string, string>();
  if (hashes.length === 0) {
    return { byIdentity, byUsageScopeHash };
  }
  for (const hashChunk of chunkIds(hashes)) {
    const versions = await db.agentComponentVersion.findMany({
      where: {
        organizationId,
        componentKind: { in: kinds },
        contentHash: { in: hashChunk },
        definitionVersionId: { not: null },
      },
      select: {
        componentKind: true,
        componentKey: true,
        contentHash: true,
        usageScopeHash: true,
        definitionVersion: { select: { definitionHash: true } },
      },
      orderBy: [
        { componentKind: "asc" },
        { componentKey: "asc" },
        { contentHash: "asc" },
        { id: "asc" },
      ],
    });
    for (const v of versions) {
      const definitionHash = v.definitionVersion?.definitionHash;
      const identityKey = inventoryVersionIdentityKey(
        v.componentKind,
        v.componentKey,
        v.contentHash
      );
      if (definitionHash && !byIdentity.has(identityKey)) {
        byIdentity.set(identityKey, definitionHash);
      }
      if (
        definitionHash &&
        v.usageScopeHash &&
        !byUsageScopeHash.has(v.usageScopeHash)
      ) {
        byUsageScopeHash.set(v.usageScopeHash, definitionHash);
      }
    }
  }
  return { byIdentity, byUsageScopeHash };
}

export function inventoryVersionIdentityKey(
  componentKind: string,
  componentKey: string | null,
  contentHash: string
): string {
  return `${componentKind.toLowerCase()}\u0000${(componentKey ?? "").toLowerCase()}\u0000${contentHash}`;
}

const ID_CHUNK_SIZE = 1000;

function chunkIds(ids: readonly string[]): string[][] {
  const chunks: string[][] = [];
  for (let offset = 0; offset < ids.length; offset += ID_CHUNK_SIZE) {
    chunks.push([...ids.slice(offset, offset + ID_CHUNK_SIZE)]);
  }
  return chunks;
}

export type InventoryDefinitionHashes = {
  byIdentity: Map<string, string>;
  byUsageScopeHash: Map<string, string>;
};

export function withRedactedRevisionDefinitionHashes<
  T extends {
    componentVersionHash: string | null;
    definitionHash: string | null;
  },
>(rows: readonly T[], byUsageScopeHash: ReadonlyMap<string, string>): T[] {
  return rows.map((row) => {
    const definitionHash =
      row.definitionHash === null && row.componentVersionHash !== null
        ? byUsageScopeHash.get(row.componentVersionHash)
        : undefined;
    return definitionHash ? { ...row, definitionHash } : row;
  });
}
