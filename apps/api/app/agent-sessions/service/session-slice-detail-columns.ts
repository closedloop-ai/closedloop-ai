import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { Prisma } from "@repo/database";
import { projectNullableIndexKey } from "@/lib/index-key-projection";
import { toAttributionColumns } from "./persist-session-children";

export function toIndexBoundAttributionColumns(session: SyncedAgentSession) {
  const raw = toAttributionColumns(session);
  const repositoryFullNameKey = projectNullableIndexKey(raw.repositoryFullName);
  return {
    columns: { ...raw, repositoryFullName: repositoryFullNameKey.value },
    repositoryFullNameKey,
  };
}

export function toDataSyncLevelPatch(level: DataSyncLevel | undefined): {
  dataSyncLevel?: DataSyncLevel;
} {
  return level === undefined ? {} : { dataSyncLevel: level };
}

export function toAuthoritativeCostPatch(
  session: Readonly<{ authoritativeCostUsd?: number }>,
  stored: { costUsd?: Prisma.Decimal | null; isFreshDelivery: boolean }
): { authoritativeCostUsd?: Prisma.Decimal } {
  if (session.authoritativeCostUsd === undefined) {
    return {};
  }
  if (stored.costUsd != null && !stored.isFreshDelivery) {
    return {};
  }
  return {
    authoritativeCostUsd: new Prisma.Decimal(
      session.authoritativeCostUsd.toFixed(6)
    ),
  };
}
