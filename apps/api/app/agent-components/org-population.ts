import "server-only";

import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { Prisma, withDb } from "@repo/database";
import { countPredicateBindParameters } from "@/lib/postgres-bind-parameters";
import {
  type UsageContentScope,
  usageContentScopeWhere,
} from "./content-hash-identity";
import {
  inventoryVersionIdentityKey,
  resolveDefinitionHashes,
  resolveInventoryDefinitionHashes,
  withRedactedRevisionDefinitionHashes,
} from "./definition-hash-resolution";
import {
  foldedIdentityKeys,
  usageNameIdentityWhere,
} from "./detail-usage-reads";
import {
  buildInventorySlugById,
  collectNameMatchedIdentities,
  foldFkUsageIntoMerged,
  foldOrphanUsageIntoMerged,
  type InventoryRow,
  type MergedComponent,
  mergeComponentRows,
  type UsageGroupRow,
} from "./identity";
import {
  loadOrphanUsageRows,
  readOrgInventoryRows,
  SEARCH_IDENTITY_ARM_BIND_WIDTH,
  type UsageSearchFacet,
  usageSearchWherePasses,
} from "./org-population-reads";
import {
  loadPluginChildUsage,
  type PackUsageBucket,
  pluginPackCandidates,
  sumPluginChildUsage,
  type UsageWindow,
  usageWindowWhere,
} from "./plugin-child-usage";
import {
  INVENTORY_USAGE_ID_CHUNK_SIZE,
  orArmsPerStatement,
} from "./usage-bind-budget";

export function groupUsageByComponentId(
  rows: UsageGroupRow[]
): Map<string, UsageGroupRow[]> {
  const byComponent = new Map<string, UsageGroupRow[]>();
  for (const row of rows) {
    if (row.agentComponentId === null) {
      continue;
    }
    const list = byComponent.get(row.agentComponentId);
    if (list) {
      list.push(row);
    } else {
      byComponent.set(row.agentComponentId, [row]);
    }
  }
  return byComponent;
}

export function loadUsageGroupsForInventory(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  inventoryIds: string[],
  window: UsageWindow = {},
  contentScope: UsageContentScope | null = null,
  kinds: readonly string[] | undefined = undefined,
  searchFacet: UsageSearchFacet | null = null
): Promise<UsageGroupRow[]> {
  if (inventoryIds.length === 0) {
    return Promise.resolve([]);
  }
  const whereForChunk = (
    idChunk: string[],
    searchPass: Prisma.AgentComponentSessionUsageWhereInput
  ): Prisma.AgentComponentSessionUsageWhereInput => ({
    agentComponentId: { in: idChunk },
    ...(kinds && kinds.length > 0 ? { componentKind: { in: [...kinds] } } : {}),
    ...combineOrOwningPredicates([
      searchPass,
      usageContentScopeWhere(contentScope),
    ]),
    ...usageWindowWhere(window),
  });
  return runUsageGroupByPasses(
    db,
    organizationId,
    inventoryIds,
    whereForChunk,
    searchFacet
  );
}

function runUsageGroupByPasses(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  inventoryIds: string[],
  whereForChunk: (
    idChunk: string[],
    searchPass: Prisma.AgentComponentSessionUsageWhereInput
  ) => Prisma.AgentComponentSessionUsageWhereInput,
  searchFacet: UsageSearchFacet | null
): Promise<UsageGroupRow[]> {
  const armBudget = orArmsPerStatement(
    countPredicateBindParameters(whereForChunk([], {})),
    SEARCH_IDENTITY_ARM_BIND_WIDTH,
    2
  );
  return runUsageGroupByPassList(
    db,
    organizationId,
    inventoryIds,
    whereForChunk,
    usageSearchWherePasses(searchFacet, armBudget)
  );
}

async function runUsageGroupByPassList(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  inventoryIds: string[],
  whereForChunk: (
    idChunk: string[],
    searchPass: Prisma.AgentComponentSessionUsageWhereInput
  ) => Prisma.AgentComponentSessionUsageWhereInput,
  passes: readonly Prisma.AgentComponentSessionUsageWhereInput[]
): Promise<UsageGroupRow[]> {
  const rows: UsageGroupRow[] = [];
  for (const searchPass of passes) {
    const passRows = await runUsageGroupByChunked(
      db,
      organizationId,
      inventoryIds,
      (idChunk) => whereForChunk(idChunk, searchPass)
    );
    for (const row of passRows) {
      rows.push(row);
    }
  }
  return rows;
}

function combineOrOwningPredicates(
  fragments: readonly (
    | Prisma.AgentComponentSessionUsageWhereInput
    | undefined
  )[]
): Prisma.AgentComponentSessionUsageWhereInput {
  const present = fragments.filter(
    (fragment): fragment is Prisma.AgentComponentSessionUsageWhereInput =>
      fragment !== undefined && Object.keys(fragment).length > 0
  );
  if (present.length <= 1) {
    return present[0] ?? {};
  }
  return { AND: present };
}

export async function loadUsageGroupsLinkedElsewhere(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  kind: string,
  keys: readonly string[],
  otherInventoryIds: readonly string[],
  contentScope: UsageContentScope | null = null
): Promise<UsageGroupRow[]> {
  if (keys.length === 0 || otherInventoryIds.length === 0) {
    return [];
  }
  const contentWhere = usageContentScopeWhere(contentScope);
  const rows: UsageGroupRow[] = [];
  for (const keyChunk of identityKeyChunks(keys, kind, contentWhere)) {
    const nameWhere: Prisma.AgentComponentSessionUsageWhereInput =
      usageNameIdentityWhere(keyChunk);
    const chunkRows = await runUsageGroupByChunked(
      db,
      organizationId,
      [...otherInventoryIds],
      (idChunk) => ({
        agentComponentId: { in: idChunk },
        componentKind: kind,
        AND: contentWhere ? [nameWhere, contentWhere] : [nameWhere],
      })
    );
    for (const row of chunkRows) {
      rows.push(row);
    }
  }
  return rows;
}

function identityKeyChunks(
  keys: readonly string[],
  kind: string,
  contentWhere: Prisma.AgentComponentSessionUsageWhereInput | undefined
): string[][] {
  const folded = foldedIdentityKeys(keys);
  const nonAliasBindCount = countPredicateBindParameters({
    componentKind: kind,
    ...(contentWhere ? { AND: [contentWhere] } : {}),
  });
  const sharedBudget = INVENTORY_USAGE_ID_CHUNK_SIZE - nonAliasBindCount;
  const chunkSize = Math.max(1, Math.floor(sharedBudget / 2));
  const chunks: string[][] = [];
  for (let offset = 0; offset < folded.length; offset += chunkSize) {
    chunks.push(folded.slice(offset, offset + chunkSize));
  }
  return chunks;
}

function inventoryUsageIdChunkSize(
  whereForChunk: (
    idChunk: string[]
  ) => Prisma.AgentComponentSessionUsageWhereInput
): number {
  return Math.max(
    1,
    INVENTORY_USAGE_ID_CHUNK_SIZE -
      countPredicateBindParameters(whereForChunk([]))
  );
}

async function runUsageGroupByChunked(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  inventoryIds: string[],
  whereForChunk: (
    idChunk: string[]
  ) => Prisma.AgentComponentSessionUsageWhereInput
): Promise<UsageGroupRow[]> {
  const rows: UsageGroupRow[] = [];
  const chunkSize = inventoryUsageIdChunkSize(whereForChunk);
  for (let offset = 0; offset < inventoryIds.length; offset += chunkSize) {
    const idChunk = inventoryIds.slice(offset, offset + chunkSize);
    const chunkRows = await runUsageGroupBy(
      db,
      organizationId,
      whereForChunk(idChunk)
    );
    for (const row of chunkRows) {
      rows.push(row);
    }
  }
  return rows;
}

async function runUsageGroupBy(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  organizationId: string,
  usageWhere: Prisma.AgentComponentSessionUsageWhereInput
): Promise<UsageGroupRow[]> {
  const groups = await db.agentComponentSessionUsage.groupBy({
    by: [
      "agentComponentId",
      "componentKind",
      "componentKey",
      "agentSessionId",
      "gitBranch",
      "harness",
      "componentVersionHash",
      "definitionVersionId",
    ],
    where: {
      ...usageWhere,
      session: {
        artifact: {
          organizationId,
        },
      },
    },
    _sum: { invocationCount: true, errorCount: true },
    _max: { lastInvokedAt: true },
  });
  const definitionHashById = await resolveDefinitionHashes(
    db,
    organizationId,
    groups.map((g) => g.definitionVersionId)
  );
  return groups.map((g) => ({
    agentComponentId: g.agentComponentId,
    agentSessionId: g.agentSessionId,
    gitBranch: g.gitBranch,
    harness: g.harness,
    componentKind: g.componentKind,
    componentKey: g.componentKey,
    componentVersionHash: g.componentVersionHash,
    definitionHash: g.definitionVersionId
      ? (definitionHashById.get(g.definitionVersionId) ?? null)
      : null,
    _sum: g._sum,
    _max: g._max,
  }));
}

function applyPackRollupToPlugin(
  plugin: MergedComponent,
  byPack: Map<string, PackUsageBucket>
): void {
  const rollup = sumPluginChildUsage(pluginPackCandidates(plugin), byPack);
  plugin.totalInvocations = rollup.invocations;
  plugin.totalErrors = rollup.errors;
  plugin.sessionIds = rollup.sessionIds;
  plugin.lastInvokedAt = rollup.lastInvokedAt;
}

async function applyPluginChildUsageRollup(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  mergedMap: Map<string, MergedComponent>,
  organizationId: string,
  window: UsageWindow = {}
): Promise<void> {
  const plugins = [...mergedMap.values()].filter(
    (m) => m.kind === AgentComponentKind.Plugin
  );
  if (plugins.length === 0) {
    return;
  }

  const byPack = await loadPluginChildUsage(
    db,
    plugins,
    organizationId,
    window
  );

  const seenPluginSlugs = new Set<string>();
  for (const plugin of plugins) {
    if (seenPluginSlugs.has(plugin.slug)) {
      zeroPluginUsage(plugin);
      continue;
    }
    seenPluginSlugs.add(plugin.slug);
    applyPackRollupToPlugin(plugin, byPack);
  }
}

function zeroPluginUsage(plugin: MergedComponent): void {
  plugin.totalInvocations = 0;
  plugin.totalErrors = 0;
  plugin.sessionIds = new Set();
  plugin.lastInvokedAt = null;
}

const NON_USAGE_TRACKED_KINDS: ReadonlySet<string> = new Set<string>([
  AgentComponentKind.Hook,
  AgentComponentKind.Config,
]);

function dropZeroWindowUsage(mergedMap: Map<string, MergedComponent>): void {
  for (const [slug, merged] of mergedMap) {
    if (NON_USAGE_TRACKED_KINDS.has(merged.kind)) {
      continue;
    }
    if (merged.totalInvocations === 0 && merged.sessionIds.size === 0) {
      mergedMap.delete(slug);
    }
  }
}

export type OrgPopulationQuery = {
  organizationId: string;
  kinds?: readonly string[];
  search?: string;
  window?: UsageWindow;
};

export async function buildOrgComponentPopulation(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  query: OrgPopulationQuery
): Promise<Map<string, MergedComponent>> {
  const { organizationId, kinds, search } = query;
  const window = query.window ?? {};

  const { inventoryRows, usageGroups, orphanUsageRows } =
    await readUsageSnapshot(organizationId, { kinds, search }, window);

  const inventoryDefinitionHashes = await resolveInventoryDefinitionHashes(
    db,
    organizationId,
    inventoryRows.map((row) => ({
      componentKind: row.componentKind,
      componentKey: row.componentKey,
      contentHash: row.contentHash,
    }))
  );
  const typedInventoryRows: InventoryRow[] = inventoryRows.map((row) => ({
    ...row,
    definitionHash: row.contentHash
      ? (inventoryDefinitionHashes.byIdentity.get(
          inventoryVersionIdentityKey(
            row.componentKind,
            row.componentKey,
            row.contentHash
          )
        ) ?? null)
      : null,
  }));

  const usageByComponentId = groupUsageByComponentId(
    withRedactedRevisionDefinitionHashes(
      usageGroups,
      inventoryDefinitionHashes.byUsageScopeHash
    )
  );

  const mergedMap = mergeComponentRows(typedInventoryRows);

  foldFkUsageIntoMerged(
    mergedMap,
    buildInventorySlugById(typedInventoryRows),
    usageByComponentId
  );

  foldOrphanUsageIntoMerged(
    mergedMap,
    withRedactedRevisionDefinitionHashes(
      orphanUsageRows,
      inventoryDefinitionHashes.byUsageScopeHash
    )
  );

  await applyPluginChildUsageRollup(db, mergedMap, organizationId, window);

  if (window.start || window.end) {
    dropZeroWindowUsage(mergedMap);
  }

  return mergedMap;
}

const USAGE_SNAPSHOT_TX_TIMEOUT_MS = 30_000;

async function readUsageSnapshot(
  organizationId: string,
  facets: { kinds?: readonly string[]; search?: string },
  window: UsageWindow
) {
  const { kinds, search } = facets;
  return await withDb.tx(
    async (tx) => {
      const inventoryRows = await readOrgInventoryRows(tx, organizationId, {
        kinds: kinds ? [...kinds] : undefined,
        search,
      });
      const nameMatchedIdentities = collectNameMatchedIdentities(
        inventoryRows,
        search
      );
      const usageGroups = await loadUsageGroupsForInventory(
        tx,
        organizationId,
        inventoryRows.map((row) => row.id),
        window,
        null,
        kinds,
        { search, nameMatchedIdentities }
      );
      const orphanUsageRows = await loadOrphanUsageRows(
        tx,
        organizationId,
        { kinds, search, nameMatchedIdentities },
        window
      );
      return { inventoryRows, usageGroups, orphanUsageRows };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: USAGE_SNAPSHOT_TX_TIMEOUT_MS,
    }
  );
}
