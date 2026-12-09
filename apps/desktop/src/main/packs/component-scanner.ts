import { createHash } from "node:crypto";
import {
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component";
import { PLUGIN_CHILD_KINDS_SQL_LIST } from "../database/db-helpers.js";
import type { DesktopPrisma } from "../database/prisma-client.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  type ClaudePluginRegistryEntry,
  RESERVED_PLUGIN_PACK_IDS,
  readClaudeInstalledPluginRegistry,
  readClaudeKnownMarketplaceSources,
} from "./claude-plugin-registry.js";
import {
  applyComponentTombstone,
  reserveComponentOrderingKey,
} from "./component-tombstone.js";
import {
  buildChildCandidatePageSql,
  buildPackLinkClaimSql,
  type ChildOwnershipRow,
  comparePackClaimSpecificity,
  groupChildrenByNewOwner,
  PACK_LINK_READ_PAGE,
  PACK_LINK_WRITE_CHUNK,
  type PackLinkClaim,
  packLinkClaimParams,
  selectTombstonedPackIdsToClear,
} from "./pack-link-ownership.js";

export type PackScannerDb = DesktopPrisma;

export type ComponentScannerSummary = {
  upserted: number;
  tombstoned: number;
  packIdBackfills: number;
  packIdUnlinks: number;
};

export type InstalledPluginDiscoverySummary = {
  discovered: number;
  tombstoned: number;
};

/**
 * One installed plugin resolved from a harness's on-disk registry. `harness`
 * is the vendor axis (currently only `Harness.Claude`); `marketplace` is the
 * source marketplace the plugin was installed from (or `null` for a plugin
 * installed directly into the harness with no marketplace). `sourceUrl` is that
 * marketplace's upstream source from the harness's marketplace registry.
 */
type InstalledPlugin = {
  pluginName: string;
  marketplace: string | null;
  installPath: string;
  version: string | null;
  sourceUrl: string | null;
  harness: Harness;
};

function deterministicPluginComponentId(
  packId: string,
  harness: string,
  installPath: string
): string {
  return createHash("sha256")
    .update(`plugin|${harness}|${installPath}|${packId}`)
    .digest("hex")
    .slice(0, 32);
}

export async function projectPacksToComponents(
  db: PackScannerDb,
  packLinkChunkSize: number = PACK_LINK_WRITE_CHUNK
): Promise<ComponentScannerSummary> {
  const summary: ComponentScannerSummary = {
    upserted: 0,
    tombstoned: 0,
    packIdBackfills: 0,
    packIdUnlinks: 0,
  };

  let packs: Array<{
    packId: string;
    harness: string;
    installPath: string;
    installKind: string | null;
    sourceUrl: string | null;
    version: string | null;
    detectedAt: string | null;
    lastSeenAt: string | null;
    uninstalledAt: string | null;
  }>;
  try {
    packs = await db.client.agentPack.findMany({
      orderBy: [{ packId: "asc" }, { harness: "asc" }, { installPath: "asc" }],
      select: {
        packId: true,
        harness: true,
        installPath: true,
        installKind: true,
        sourceUrl: true,
        version: true,
        detectedAt: true,
        lastSeenAt: true,
        uninstalledAt: true,
      },
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "component-scanner",
      `projectPacksToComponents: failed to read agent_packs: ${msg}`
    );
    return summary;
  }

  const now = new Date().toISOString();

  for (const pack of packs) {
    const compId = deterministicPluginComponentId(
      pack.packId,
      pack.harness,
      pack.installPath
    );

    if (pack.uninstalledAt === null) {
      await upsertPluginComponent(db, compId, pack, now, summary);
    } else {
      await tombstonePluginComponent(
        db,
        compId,
        pack.uninstalledAt,
        now,
        summary
      );
    }
  }

  await backfillChildPackIds(db, packs, now, packLinkChunkSize, summary);

  return summary;
}

async function upsertPluginComponent(
  db: PackScannerDb,
  compId: string,
  pack: {
    packId: string;
    harness: string;
    installPath: string;
    installKind: string | null;
    sourceUrl: string | null;
    version: string | null;
    detectedAt: string | null;
    lastSeenAt: string | null;
  },
  now: string,
  summary: ComponentScannerSummary
): Promise<void> {
  try {
    await db.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_components
           (id, component_kind, external_id, component_key, name, version,
            harness, source_url, install_path, pack_id,
            first_seen_at, last_seen_at, uninstalled_at)
         VALUES ($1, 'plugin', $2, $3, $3, $4, $5, $6, $7, $3, $8, $9, NULL)
         ON CONFLICT (component_kind, external_id) DO UPDATE SET
           name        = excluded.name,
           version     = COALESCE(excluded.version, agent_components.version),
           harness     = excluded.harness,
           source_url  = COALESCE(excluded.source_url, agent_components.source_url),
           install_path = excluded.install_path,
           pack_id     = excluded.pack_id,
           last_seen_at = excluded.last_seen_at,
           uninstalled_at = NULL`,
        compId,
        `${pack.harness}|${pack.installPath}|${pack.packId}`,
        pack.packId,
        pack.version ?? null,
        pack.harness,
        pack.sourceUrl ?? null,
        pack.installPath,
        pack.detectedAt ?? now,
        pack.lastSeenAt ?? now
      )
    );
    summary.upserted++;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "component-scanner",
      `upsertPluginComponent(${pack.packId}): ${msg}`
    );
  }
}

async function tombstonePluginComponent(
  db: PackScannerDb,
  compId: string,
  uninstalledAt: string,
  now: string,
  summary: ComponentScannerSummary
): Promise<void> {
  try {
    await applyComponentTombstone(db, {
      uninstalledAt,
      scanInstant: now,
      whereSql: "id = $3 AND uninstalled_at IS NULL",
      whereParams: [compId],
    });
    summary.tombstoned++;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "component-scanner",
      `tombstonePluginComponent(${compId}): ${msg}`
    );
  }
}

async function backfillChildPackIds(
  db: PackScannerDb,
  packs: Array<{
    packId: string;
    installPath: string;
    uninstalledAt: string | null;
  }>,
  now: string,
  chunkSize: number,
  summary: ComponentScannerSummary
): Promise<void> {
  await clearTombstonedPackLinks(db, packs, now, summary);

  const claimOrder = packs
    .filter((pack) => pack.uninstalledAt === null)
    .sort(comparePackClaimSpecificity);

  const width = Math.max(1, Math.floor(chunkSize));
  let afterId: string | null = null;
  for (;;) {
    let page: ChildOwnershipRow[];
    try {
      page = await readChildCandidatePage(db, afterId);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      gatewayLog.warn(
        "component-scanner",
        `backfillChildPackIds: failed to read child rows: ${msg}`
      );
      return;
    }
    const lastRow = page.at(-1);
    if (lastRow === undefined) {
      return;
    }
    for (const [packId, claims] of groupChildrenByNewOwner(page, claimOrder)) {
      await claimChildrenForPack(db, packId, claims, now, width, summary);
    }
    if (page.length < PACK_LINK_READ_PAGE) {
      return;
    }
    afterId = lastRow.id;
  }
}

async function clearTombstonedPackLinks(
  db: PackScannerDb,
  packs: Array<{
    packId: string;
    installPath: string;
    uninstalledAt: string | null;
  }>,
  now: string,
  summary: ComponentScannerSummary
): Promise<void> {
  for (const packId of selectTombstonedPackIdsToClear(packs)) {
    try {
      const affected = await db.write(async (client) => {
        const orderingKey = await reserveComponentOrderingKey(client, now);
        return await client.$executeRawUnsafe(
          `UPDATE agent_components
           SET pack_id = NULL,
               last_seen_at = $2
           WHERE component_kind IN (${PLUGIN_CHILD_KINDS_SQL_LIST})
             AND pack_id = $1`,
          packId,
          orderingKey
        );
      });
      if (typeof affected === "number" && affected > 0) {
        summary.packIdUnlinks += affected;
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      gatewayLog.warn(
        "component-scanner",
        `clearTombstonedPackLinks(${packId}): ${msg}`
      );
    }
  }
}

async function readChildCandidatePage(
  db: PackScannerDb,
  afterId: string | null
): Promise<ChildOwnershipRow[]> {
  const sql = buildChildCandidatePageSql(afterId !== null, PACK_LINK_READ_PAGE);
  return await db.read((reader) =>
    afterId === null
      ? reader.$queryRawUnsafe<ChildOwnershipRow[]>(sql)
      : reader.$queryRawUnsafe<ChildOwnershipRow[]>(sql, afterId)
  );
}

async function claimChildrenForPack(
  db: PackScannerDb,
  packId: string,
  claims: readonly PackLinkClaim[],
  now: string,
  width: number,
  summary: ComponentScannerSummary
): Promise<void> {
  for (let start = 0; start < claims.length; start += width) {
    const chunk = claims.slice(start, start + width);
    try {
      const affected = await db.write(async (client) => {
        const orderingKey = await reserveComponentOrderingKey(client, now);
        return await client.$executeRawUnsafe(
          buildPackLinkClaimSql(chunk.length),
          packId,
          orderingKey,
          ...packLinkClaimParams(chunk)
        );
      });
      if (typeof affected === "number" && affected > 0) {
        summary.packIdBackfills += affected;
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      gatewayLog.warn(
        "component-scanner",
        `backfillChildPackIds(${packId}): ${msg}`
      );
    }
  }
}

function deterministicInstalledPluginId(externalId: string): string {
  return createHash("sha256").update(externalId).digest("hex").slice(0, 32);
}

function installedPluginExternalId(plugin: InstalledPlugin): string {
  const market = plugin.marketplace ?? "";
  return `installed-plugin|${plugin.harness}|${market}|${plugin.pluginName}`;
}

function resolveClaudeInstalledPlugins(): {
  entries: InstalledPlugin[];
  registryAuthoritative: boolean;
} {
  const read = readClaudeInstalledPluginRegistry();
  if (read.status !== "ok") {
    return { entries: [], registryAuthoritative: false };
  }

  const marketplaceSources = readClaudeKnownMarketplaceSources();
  const entries: InstalledPlugin[] = [];
  for (const entry of read.entries) {
    if (isReservedRegistryEntry(entry)) {
      continue;
    }
    entries.push({
      pluginName: entry.pluginName,
      marketplace: entry.marketplace,
      installPath: entry.installPath,
      version: entry.version,
      sourceUrl:
        entry.marketplace === null
          ? null
          : (marketplaceSources.get(entry.marketplace) ?? null),
      harness: Harness.Claude,
    });
  }
  return { entries, registryAuthoritative: true };
}

function isReservedRegistryEntry(entry: ClaudePluginRegistryEntry): boolean {
  return (
    (entry.marketplace !== null &&
      RESERVED_PLUGIN_PACK_IDS.has(entry.marketplace)) ||
    RESERVED_PLUGIN_PACK_IDS.has(entry.pluginName)
  );
}

export async function discoverInstalledPlugins(
  db: PackScannerDb
): Promise<InstalledPluginDiscoverySummary> {
  const summary: InstalledPluginDiscoverySummary = {
    discovered: 0,
    tombstoned: 0,
  };

  const { entries, registryAuthoritative } = resolveClaudeInstalledPlugins();
  if (!registryAuthoritative) {
    return summary;
  }

  const byExternalId = new Map<string, InstalledPlugin>();
  for (const plugin of entries) {
    byExternalId.set(installedPluginExternalId(plugin), plugin);
  }

  const now = new Date().toISOString();
  for (const [externalId, plugin] of byExternalId) {
    await upsertInstalledPluginComponent(db, plugin, externalId, now, summary);
  }

  await tombstoneMissingInstalledPlugins(
    db,
    new Set(byExternalId.keys()),
    now,
    summary
  );
  return summary;
}

async function upsertInstalledPluginComponent(
  db: PackScannerDb,
  plugin: InstalledPlugin,
  externalId: string,
  now: string,
  summary: InstalledPluginDiscoverySummary
): Promise<void> {
  const compId = deterministicInstalledPluginId(externalId);
  try {
    await db.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_components
           (id, component_kind, external_id, component_key, name, version,
            harness, install_path, pack_id,
            first_seen_at, last_seen_at, uninstalled_at, source_url)
         VALUES ($1, $2, $3, $4, $4, $5, $6, $7, $4, $8, $8, NULL, $9)
         ON CONFLICT (component_kind, external_id) DO UPDATE SET
           name         = excluded.name,
           version      = COALESCE(excluded.version, agent_components.version),
           harness      = excluded.harness,
           install_path = excluded.install_path,
           source_url   = COALESCE(excluded.source_url, agent_components.source_url),
           last_seen_at = excluded.last_seen_at,
           uninstalled_at = NULL`,
        compId,
        AgentComponentKind.Plugin,
        externalId,
        plugin.pluginName,
        plugin.version ?? null,
        plugin.harness,
        plugin.installPath,
        now,
        plugin.sourceUrl
      )
    );
    summary.discovered++;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "component-scanner",
      `upsertInstalledPluginComponent(${plugin.pluginName}): ${msg}`
    );
  }
}

async function tombstoneMissingInstalledPlugins(
  db: PackScannerDb,
  liveExternalIds: Set<string>,
  now: string,
  summary: InstalledPluginDiscoverySummary
): Promise<void> {
  let rows: Array<{ id: string; externalId: string }>;
  try {
    rows = await db.client.$queryRawUnsafe<
      Array<{ id: string; externalId: string }>
    >(
      `SELECT id, external_id AS "externalId"
       FROM agent_components
       WHERE component_kind = $1
         AND external_id LIKE 'installed-plugin|%'
         AND uninstalled_at IS NULL`,
      AgentComponentKind.Plugin
    );
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "component-scanner",
      `tombstoneMissingInstalledPlugins: failed to read rows: ${msg}`
    );
    return;
  }

  for (const row of rows) {
    if (liveExternalIds.has(row.externalId)) {
      continue;
    }
    try {
      await applyComponentTombstone(db, {
        uninstalledAt: now,
        scanInstant: now,
        whereSql: "id = $3 AND uninstalled_at IS NULL",
        whereParams: [row.id],
      });
      summary.tombstoned++;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      gatewayLog.warn(
        "component-scanner",
        `tombstoneMissingInstalledPlugins(${row.id}): ${msg}`
      );
    }
  }
}
