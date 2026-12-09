import "server-only";

import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import type { Prisma, withDb } from "@repo/database";
import { componentVersionKeyWhere } from "../../definition-registry/service";
import type { DetailIdentityScope } from "../content-hash-identity";
import type { DetailUsageIdentity } from "./detail-usage-identity";
import { resolveVersionScopeKeys } from "./detail-version-history";

export type VersionUsageIdentity = {
  liveInventoryWhere: Prisma.AgentComponentWhereInput;
  usageIdentity: DetailUsageIdentity;
  knownContentHashes: ReadonlySet<string>;
  definitionHashByContentHash: ReadonlyMap<string, string>;
  usageScopeHashByContentHash: ReadonlyMap<string, string>;
};

export async function resolveComponentIdentity(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  scope: DetailIdentityScope
): Promise<VersionUsageIdentity | null> {
  if (scope.orphanOnly) {
    return null;
  }
  const liveInventoryWhere: Prisma.AgentComponentWhereInput = {
    organizationId,
    componentKind: kind,
    uninstalledAt: null,
    ...scope.inventoryWhere,
  };
  const inventoryRows = await db.agentComponent.findMany({
    where: liveInventoryWhere,
    select: { componentKind: true, componentKey: true, name: true },
  });
  if (inventoryRows.length === 0) {
    return null;
  }
  const versionKeys = resolveVersionScopeKeys(scope.keys, scope.key);
  const versionRows = await db.agentComponentVersion.findMany({
    where: componentVersionKeyWhere(organizationId, kind, versionKeys),
    select: {
      contentHash: true,
      content: true,
      usageScopeHash: true,
      definitionVersion: { select: { definitionHash: true } },
    },
  });
  const knownContentHashes = new Set<string>();
  const definitionHashByContentHash = new Map<string, string>();
  const usageScopeHashByContentHash = new Map<string, string>();
  for (const row of versionRows) {
    knownContentHashes.add(row.contentHash);
    const exact = row.definitionVersion?.definitionHash;
    if (exact) {
      definitionHashByContentHash.set(row.contentHash, exact);
    }
    const usageScopeHash =
      row.usageScopeHash ?? usageScopeHashForContent(row.content, kind);
    if (usageScopeHash) {
      usageScopeHashByContentHash.set(row.contentHash, usageScopeHash);
    }
  }
  return {
    liveInventoryWhere,
    usageIdentity: {
      kind,
      key: scope.key,
      keys: scope.keys,
      inventoryRows,
    },
    knownContentHashes,
    definitionHashByContentHash,
    usageScopeHashByContentHash,
  };
}
