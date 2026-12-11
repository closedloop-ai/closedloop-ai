import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import type { DesktopPrisma } from "../database/prisma-client.js";
import { gatewayLog } from "../logging/gateway-logger.js";

export async function pruneStaleRows(
  db: DesktopPrisma,
  scanStartedAt: string
): Promise<void> {
  const stale = { lastSeenAt: { lt: scanStartedAt }, uninstalledAt: null };
  try {
    await db.write(async (client) => {
      const held = (
        await client.agentPack.findMany({
          where: stale,
          select: { packId: true, harness: true, installPath: true },
        })
      ).filter((row) => isTccProtectedPath(row.installPath));
      return client.agentPack.updateMany({
        where: held.length > 0 ? { ...stale, NOT: held } : stale,
        data: { uninstalledAt: scanStartedAt },
      });
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn("pack-scanner", `tombstone agent_packs failed: ${msg}`);
  }
  try {
    await db.write(async (client) => {
      const heldIds = (
        await client.skill.findMany({
          where: stale,
          select: { skillId: true, installPath: true },
        })
      )
        .filter((row) => isTccProtectedPath(row.installPath))
        .map((row) => row.skillId);
      return client.skill.updateMany({
        where:
          heldIds.length > 0
            ? { ...stale, skillId: { notIn: heldIds } }
            : stale,
        data: { uninstalledAt: scanStartedAt },
      });
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn("pack-scanner", `tombstone skills failed: ${msg}`);
  }
  try {
    await db.write(async (client) => {
      const staleAssociation = { lastSeenAt: { lt: scanStartedAt } };
      const held = (
        await client.projectPackAssociation.findMany({
          where: staleAssociation,
          select: { projectPath: true, packId: true },
        })
      ).filter(
        (row) =>
          !STAT_ONLY_ASSOCIATION_PACKS.has(row.packId) &&
          isTccProtectedPath(row.projectPath)
      );
      return client.projectPackAssociation.deleteMany({
        where:
          held.length > 0
            ? { ...staleAssociation, NOT: held }
            : staleAssociation,
      });
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "pack-scanner",
      `prune project_pack_associations failed: ${msg}`
    );
  }
}

const STAT_ONLY_ASSOCIATION_PACKS: ReadonlySet<string> = new Set(["gstack"]);
