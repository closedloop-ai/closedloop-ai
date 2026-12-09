import type { DesktopPrisma, WalProbeHealth } from "../prisma-client.js";
import {
  STORE_INTEGRITY_INDEX_SQL,
  storeIntegrityQuickCheckSql,
} from "./store-integrity-sql.js";

export function runStoreIntegrityCheck(
  prisma: DesktopPrisma,
  maxErrors: number
): Promise<{
  quickRows: Record<string, unknown>[];
  indexRows: { name: string }[];
}> {
  return prisma.read(async (reader) => ({
    quickRows: await reader.$queryRawUnsafe<Record<string, unknown>[]>(
      storeIntegrityQuickCheckSql(maxErrors)
    ),
    indexRows: await reader.$queryRawUnsafe<{ name: string }[]>(
      STORE_INTEGRITY_INDEX_SQL
    ),
  }));
}

export function readWalProbeHealth(
  prisma: DesktopPrisma
): Promise<WalProbeHealth> {
  return Promise.resolve(prisma.readWalProbeHealth());
}
