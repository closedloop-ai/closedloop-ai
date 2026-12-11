import "server-only";

import { NumeratorProvider } from "@repo/api/src/types/numerator-provider";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { isPenseroIntegrationRolloutEnabled } from "@/app/settings/pensero/pensero-rollout-feature";
import type { FeatureFlagIdentity } from "@/lib/feature-flag-identity";
import {
  attributeDeliveryPoints,
  type DeliveryPointAttribution,
  type DeliveryPointAttributionRow,
  type DeliveryPointWindow,
} from "./delivery-point-attribution";
import { requireDeliveryPointProvider } from "./delivery-point-store";
import { chunked } from "./lookup-chunk";

export async function readPenseroBranchDeliveryPoints(
  identity: FeatureFlagIdentity,
  organizationId: string,
  branchArtifactIds: readonly string[],
  window?: DeliveryPointWindow
): Promise<DeliveryPointAttribution | null> {
  if (!(await isPenseroIntegrationRolloutEnabled(identity))) {
    return null;
  }
  return await readBranchDeliveryPoints(
    organizationId,
    NumeratorProvider.Pensero,
    branchArtifactIds,
    window
  );
}

const ATTRIBUTION_SELECT = {
  id: true,
  points: true,
  branchArtifactId: true,
  providerInteractionId: true,
  deliveredOn: true,
} as const;

const SNAPSHOT_TX_TIMEOUT_MS = 30_000;

async function readBranchDeliveryPoints(
  organizationId: string,
  providerId: NumeratorProvider,
  branchArtifactIds: readonly string[],
  window: DeliveryPointWindow | undefined
): Promise<DeliveryPointAttribution> {
  const provider = requireDeliveryPointProvider(providerId);
  const branchIds = [...new Set(branchArtifactIds)].filter(
    (id) => id.length > 0
  );
  if (branchIds.length === 0) {
    return attributeDeliveryPoints([], branchIds, window);
  }

  return await withDb.tx(
    async (db) => {
      const anchored = await readRowsAnchoredToBranches(
        db,
        organizationId,
        provider,
        branchIds
      );
      const siblings = await readInteractionSiblings(
        db,
        organizationId,
        provider,
        interactionIdsOf(anchored)
      );
      return attributeDeliveryPoints(
        dedupeById([...anchored, ...siblings]),
        branchIds,
        window
      );
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: SNAPSHOT_TX_TIMEOUT_MS,
    }
  );
}

type StoredProvider = ReturnType<typeof requireDeliveryPointProvider>;

function readRowsAnchoredToBranches(
  db: TransactionClient,
  organizationId: string,
  provider: StoredProvider,
  branchIds: readonly string[]
): Promise<DeliveryPointAttributionRow[]> {
  return collectChunked(db, branchIds, (chunk) => ({
    organizationId,
    provider,
    branchArtifactId: { in: chunk },
  }));
}

function readInteractionSiblings(
  db: TransactionClient,
  organizationId: string,
  provider: StoredProvider,
  interactionIds: readonly string[]
): Promise<DeliveryPointAttributionRow[]> {
  return collectChunked(db, interactionIds, (chunk) => ({
    organizationId,
    provider,
    providerInteractionId: { in: chunk },
  }));
}

async function collectChunked(
  db: TransactionClient,
  ids: readonly string[],
  where: (chunk: string[]) => Prisma.DeliveryPointWhereInput
): Promise<DeliveryPointAttributionRow[]> {
  if (ids.length === 0) {
    return [];
  }
  const rows: DeliveryPointAttributionRow[] = [];
  for (const chunk of chunked(ids)) {
    const page = await db.deliveryPoint.findMany({
      where: where(chunk),
      select: ATTRIBUTION_SELECT,
    });
    rows.push(...page);
  }
  return rows;
}

function interactionIdsOf(
  rows: readonly DeliveryPointAttributionRow[]
): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (row.providerInteractionId) {
      ids.add(row.providerInteractionId);
    }
  }
  return [...ids];
}

function dedupeById(
  rows: readonly DeliveryPointAttributionRow[]
): DeliveryPointAttributionRow[] {
  const byId = new Map<string, DeliveryPointAttributionRow>();
  for (const row of rows) {
    byId.set(row.id, row);
  }
  return [...byId.values()];
}
