import type { StorageExhaustionHealth } from "../../shared/storage-exhaustion.js";
import { DATA_REVISION_IMPORT_PENDING } from "../collectors/engine/data-revision.js";
import {
  readWalProbeHealth as readWalProbeHealthRead,
  runStoreIntegrityCheck as runStoreIntegrityCheckRead,
} from "./database-integrity/store-integrity-reads.js";
import {
  type ForeignKeyIntegrityResult,
  runForeignKeyIntegrityCheck as runForeignKeyIntegrityCheckRead,
} from "./foreign-key-integrity.js";
import {
  type InvocationSyncOutboxIntegrityResult,
  runInvocationSyncOutboxIntegrityCheck as runInvocationSyncOutboxIntegrityCheckRead,
} from "./invocation-sync-outbox-integrity.js";
import {
  type InvocationTelemetryIntegrityCounts,
  runInvocationTelemetryIntegrityCheck as runInvocationTelemetryIntegrityCheckRead,
} from "./invocation-telemetry-integrity.js";
import type { DesktopPrisma, WalProbeHealth } from "./prisma-client.js";
import {
  runSessionMetadataIntegrityCheck as runSessionMetadataIntegrityCheckRead,
  type SessionMetadataIntegrityResult,
} from "./session-metadata-integrity.js";
import { readStorageExhaustionHealth as readStorageExhaustionHealthRead } from "./storage-exhaustion-integrity.js";
import {
  runTokenParityCheck as runTokenParityCheckRead,
  type TokenParityResult,
} from "./token-parity.js";

export type StoreHealthMethods = {
  runStoreIntegrityCheck(maxErrors: number): Promise<{
    quickRows: Record<string, unknown>[];
    indexRows: { name: string }[];
  }>;
  runTokenParityCheck(): Promise<TokenParityResult>;
  runInvocationTelemetryIntegrityCheck(): Promise<InvocationTelemetryIntegrityCounts>;
  runForeignKeyIntegrityCheck(): Promise<ForeignKeyIntegrityResult>;
  runSessionMetadataIntegrityCheck(): Promise<SessionMetadataIntegrityResult>;
  runInvocationSyncOutboxIntegrityCheck(): Promise<InvocationSyncOutboxIntegrityResult>;
  readWalProbeHealth(): Promise<WalProbeHealth>;
  readStorageExhaustionHealth(): Promise<StorageExhaustionHealth>;
  listImportPendingSessionIds(limit: number): Promise<string[]>;
};

export function createStoreHealthMethods(
  prisma: DesktopPrisma
): StoreHealthMethods {
  return {
    runStoreIntegrityCheck(maxErrors: number): Promise<{
      quickRows: Record<string, unknown>[];
      indexRows: { name: string }[];
    }> {
      return runStoreIntegrityCheckRead(prisma, maxErrors);
    },
    runTokenParityCheck(): Promise<TokenParityResult> {
      return runTokenParityCheckRead(prisma);
    },
    runInvocationTelemetryIntegrityCheck(): Promise<InvocationTelemetryIntegrityCounts> {
      return runInvocationTelemetryIntegrityCheckRead(prisma);
    },
    runForeignKeyIntegrityCheck(): Promise<ForeignKeyIntegrityResult> {
      return runForeignKeyIntegrityCheckRead(prisma);
    },
    runSessionMetadataIntegrityCheck(): Promise<SessionMetadataIntegrityResult> {
      return runSessionMetadataIntegrityCheckRead(prisma);
    },
    runInvocationSyncOutboxIntegrityCheck(): Promise<InvocationSyncOutboxIntegrityResult> {
      return runInvocationSyncOutboxIntegrityCheckRead(prisma);
    },
    readWalProbeHealth(): Promise<WalProbeHealth> {
      return readWalProbeHealthRead(prisma);
    },
    readStorageExhaustionHealth(): Promise<StorageExhaustionHealth> {
      return readStorageExhaustionHealthRead(prisma);
    },
    async listImportPendingSessionIds(limit: number): Promise<string[]> {
      const rows = await prisma.read((reader) =>
        reader.session.findMany({
          where: { dataRevision: DATA_REVISION_IMPORT_PENDING },
          select: { id: true },
          orderBy: { id: "asc" },
          take: Math.max(1, limit),
        })
      );
      return rows.map((row) => row.id);
    },
  };
}
