import { z } from "zod";
import {
  type StorageExhaustionHealth,
  StorageExhaustionReason,
} from "../../shared/storage-exhaustion.js";
import type { StoreIntegrityIssue } from "../telemetry/telemetry-protocol.js";
import {
  defineStoreIntegrityOptionalCheck,
  type StoreIntegrityOptionalCheck,
} from "./database-integrity/store-integrity-probe.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type StorageExhaustionReader = {
  readStorageExhaustionHealth?(): Promise<StorageExhaustionHealth>;
};

export const STORAGE_EXHAUSTION_HEALTH_SCHEMA = z.object({
  failures: z.number().int().nonnegative().safe(),
  lastReason: z
    .enum(Object.values(StorageExhaustionReason))
    .nullable()
    .default(null)
    .catch(StorageExhaustionReason.Unattributed),
  active: z.boolean().default(false),
});

export function readStorageExhaustionHealth(
  prisma: DesktopPrisma
): Promise<StorageExhaustionHealth> {
  return Promise.resolve(prisma.readStorageExhaustionHealth());
}

export function classifyStorageExhaustionHealth(
  health: StorageExhaustionHealth,
  issues: StoreIntegrityIssue[]
): void {
  if (health.failures <= 0 && !health.active) {
    return;
  }
  issues.push({
    check: "storage_exhaustion",
    category: "storage_exhausted",
    ...(health.lastReason
      ? { object: health.lastReason, objectType: "unknown" as const }
      : {}),
  });
}

export function storageExhaustionCheck(
  reader: StorageExhaustionReader
): StoreIntegrityOptionalCheck {
  return defineStoreIntegrityOptionalCheck({
    name: "storage_exhaustion",
    label: "storage exhaustion health read",
    read: reader.readStorageExhaustionHealth
      ? () => Promise.resolve(reader.readStorageExhaustionHealth?.())
      : undefined,
    schema: STORAGE_EXHAUSTION_HEALTH_SCHEMA,
    classify: classifyStorageExhaustionHealth,
    runsDuringBootImport: true,
  });
}
