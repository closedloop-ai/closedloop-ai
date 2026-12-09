import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_BACKFILL_SESSION_ID,
  AGENT_COMPONENT_INVOCATION_SYNC_STATE_SESSION_ID,
} from "../agent-sync/agent-component-invocation-sync-constants.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { Prisma } from "./generated/client.js";
import { repairInvocationSyncCanonicalization } from "./invocation-sync-canonicalization-repair.js";
import { purgeOrphanedInvocationSyncState } from "./invocation-sync-orphan-maintenance.js";
import {
  INVOCATION_ID_BIND_CHUNK_SIZE,
  loadBlockedInvocationDeliverySessionIds,
  loadForeignOwnedInvocationSessionIds,
  loadInvocationTemplatePartCounts,
  loadPendingInvocationTemplates,
  MAX_PENDING_INVOCATION_DELIVERY_PARTS,
  type RawQueryClient,
  selectPromotableInvocationSessions,
  selectSessionsWithinPartBudget,
} from "./invocation-sync-pending-templates.js";
import { redriveValidationFailedInvocationParts } from "./invocation-sync-validation-redrive.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { chunkIds } from "./synced-session-hydration-plan.js";

export type InvocationPromotionPrismaHost = Pick<
  DesktopPrisma,
  "read" | "write"
>;

const MAX_PROMOTION_SCAN_PAGES = 10;

export async function prepareInvocationSyncTarget(
  prisma: InvocationPromotionPrismaHost,
  sourceKey: string,
  templateSourceKey: string,
  sessionLimit: number,
  identity?: SignedInUserIdentity | null,
  log?: (message: string) => void
): Promise<void> {
  const purged = await purgeOrphanedInvocationSyncState(prisma);
  if (purged > 0) {
    log?.(
      `invocation sync maintenance (ISS-12165): purged derived sync state for ${purged} absent local parent(s)`
    );
  }
  await repairInvocationSyncCanonicalization(prisma, log);
  const redrive = await redriveValidationFailedInvocationParts(prisma);
  if (
    redrive &&
    (redrive.redrivenSessions > 0 || redrive.skippedMixedSessions > 0)
  ) {
    log?.(
      `invocation sync validation re-drive (ISS-6909): handed ${redrive.redrivenSessions} session(s) back to promotion, declined ${redrive.skippedMixedSessions} carrying another dead-letter cause`
    );
  }
  if (sourceKey === templateSourceKey) {
    return;
  }
  if (identity) {
    await releaseForeignOwnedDeliveryRows(prisma, sourceKey, identity);
  }
  const updatedAt = new Date().toISOString();
  await prisma.write((client) =>
    client.$transaction(async (tx) => {
      const stateRows = await tx.$queryRawUnsafe<
        {
          source_key: string;
          external_session_id: string;
          external_generation_id: string;
          source_sequence: number;
        }[]
      >(
        `SELECT source_key, external_session_id, external_generation_id,
                source_sequence
           FROM agent_component_invocation_sync_cursors
          WHERE (external_session_id = $1 AND source_key IN ($2, $3))
             OR (external_session_id = $4 AND source_key = $2)`,
        AGENT_COMPONENT_INVOCATION_SYNC_STATE_SESSION_ID,
        sourceKey,
        templateSourceKey,
        AGENT_COMPONENT_INVOCATION_SYNC_BACKFILL_SESSION_ID
      );
      const templateRevision = Number(
        stateRows.find(
          (row) =>
            row.source_key === templateSourceKey &&
            row.external_session_id ===
              AGENT_COMPONENT_INVOCATION_SYNC_STATE_SESSION_ID
        )?.source_sequence ?? 0
      );
      const targetRevision = Number(
        stateRows.find(
          (row) =>
            row.source_key === sourceKey &&
            row.external_session_id ===
              AGENT_COMPONENT_INVOCATION_SYNC_STATE_SESSION_ID
        )?.source_sequence ?? 0
      );
      if (templateRevision === 0 || targetRevision >= templateRevision) {
        return;
      }
      const pendingPartCount =
        await tx.agentComponentInvocationSyncOutbox.count({
          where: {
            sourceKey,
            status: OutboxStatus.Pending,
          },
        });
      if (pendingPartCount >= MAX_PENDING_INVOCATION_DELIVERY_PARTS) {
        return;
      }

      const backfillCursor =
        stateRows.find(
          (row) =>
            row.source_key === sourceKey &&
            row.external_session_id ===
              AGENT_COMPONENT_INVOCATION_SYNC_BACKFILL_SESSION_ID
        )?.external_generation_id ?? "";
      const boundedLimit = Math.max(1, Math.min(sessionLimit, 100));
      const scan = await scanForPromotableSessions({
        tx,
        sourceKey,
        templateSourceKey,
        backfillCursor,
        boundedLimit,
        identity: identity ?? null,
      });
      if (!scan.sawAnyCandidate) {
        await settleCandidatelessScan(tx, {
          sourceKey,
          templateRevision,
          updatedAt,
          scan,
        });
        return;
      }

      if (scan.promotableSessionIds.length === 0) {
        return;
      }
      const sessionIds = selectSessionsWithinPartBudget(
        scan.promotableSessionIds,
        await loadInvocationTemplatePartCounts(
          tx,
          templateSourceKey,
          scan.promotableSessionIds
        ),
        MAX_PENDING_INVOCATION_DELIVERY_PARTS - pendingPartCount
      );
      if (sessionIds.length === 0) {
        return;
      }
      const sessionPlaceholders = sessionIds
        .map((_, index) => `$${index + 2}`)
        .join(", ");
      await tx.$executeRawUnsafe(
        `DELETE FROM agent_component_invocation_sync_outbox
          WHERE source_key = $1
            AND external_session_id IN (${sessionPlaceholders})`,
        sourceKey,
        ...sessionIds
      );
      const clonePlaceholders = sessionIds
        .map((_, index) => `$${index + 5}`)
        .join(", ");
      await tx.$executeRawUnsafe(
        `INSERT INTO agent_component_invocation_sync_outbox
           (source_key, external_session_id, external_generation_id,
            part_index, part_count, part_hash, source_updated_at,
            data_revision, source_sequence, payload, status, attempt_count,
            next_attempt_at, last_error, pending_since, created_at, updated_at)
         SELECT $1, outbox.external_session_id,
                outbox.external_generation_id, outbox.part_index,
                outbox.part_count, outbox.part_hash,
                outbox.source_updated_at, outbox.data_revision,
                outbox.source_sequence, outbox.payload, $4, 0,
                NULL, NULL, $3, $3, $3
           FROM agent_component_invocation_sync_outbox outbox
           JOIN agent_component_invocation_sync_cursors template
             ON template.source_key = $2
            AND template.external_session_id = outbox.external_session_id
            AND template.external_generation_id = outbox.external_generation_id
          WHERE outbox.source_key = $2
            AND outbox.status = $4
            AND outbox.external_session_id IN (${clonePlaceholders})
         ON CONFLICT (source_key, external_session_id,
                      external_generation_id, part_index) DO NOTHING`,
        sourceKey,
        templateSourceKey,
        updatedAt,
        OutboxStatus.Pending,
        ...sessionIds
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO agent_component_invocation_sync_cursors
           (source_key, external_session_id, external_generation_id,
            source_sequence, updated_at)
         SELECT $1, template.external_session_id,
                template.external_generation_id,
                template.source_sequence, $3
           FROM agent_component_invocation_sync_cursors template
          WHERE template.source_key = $2
            AND template.external_session_id IN (${sessionIds
              .map((_, index) => `$${index + 4}`)
              .join(", ")})
         ON CONFLICT (source_key, external_session_id) DO UPDATE SET
           external_generation_id = excluded.external_generation_id,
           source_sequence = excluded.source_sequence,
           updated_at = excluded.updated_at
         WHERE agent_component_invocation_sync_cursors.source_sequence <
               excluded.source_sequence`,
        sourceKey,
        templateSourceKey,
        updatedAt,
        ...sessionIds
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO agent_component_invocation_sync_cursors
           (source_key, external_session_id, external_generation_id,
            source_sequence, updated_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (source_key, external_session_id) DO UPDATE SET
           external_generation_id = excluded.external_generation_id,
           source_sequence = excluded.source_sequence,
           updated_at = excluded.updated_at`,
        sourceKey,
        AGENT_COMPONENT_INVOCATION_SYNC_BACKFILL_SESSION_ID,
        sessionIds.at(-1),
        templateRevision,
        updatedAt
      );
    })
  );
}

type PromotionScanResult = {
  sawAnyCandidate: boolean;
  promotableSessionIds: string[];
  exhausted: boolean;
  scanCursor: string;
};

async function scanForPromotableSessions(input: {
  tx: RawQueryClient & Pick<Prisma.TransactionClient, "session">;
  sourceKey: string;
  templateSourceKey: string;
  backfillCursor: string;
  boundedLimit: number;
  identity: SignedInUserIdentity | null;
}): Promise<PromotionScanResult> {
  let scanCursor = input.backfillCursor;
  let wrapped = input.backfillCursor === "";
  let sawAnyCandidate = false;
  let exhausted = false;
  for (let page = 0; page < MAX_PROMOTION_SCAN_PAGES; page++) {
    const templates = await loadPendingInvocationTemplates(
      input.tx,
      input.sourceKey,
      input.templateSourceKey,
      scanCursor,
      input.boundedLimit
    );
    if (templates.length === 0) {
      if (wrapped) {
        exhausted = true;
        break;
      }
      wrapped = true;
      scanCursor = "";
      continue;
    }
    const pageSessionIds = templates.map(
      (template) => template.external_session_id
    );
    const foreign = input.identity
      ? new Set(
          await loadForeignOwnedInvocationSessionIds(
            input.tx,
            input.identity,
            pageSessionIds
          )
        )
      : new Set<string>();
    const candidateSessionIds = pageSessionIds.filter(
      (sessionId) => !foreign.has(sessionId)
    );
    if (candidateSessionIds.length === 0) {
      scanCursor = pageSessionIds.at(-1) ?? scanCursor;
      continue;
    }
    sawAnyCandidate = true;
    const promotableSessionIds = selectPromotableInvocationSessions(
      candidateSessionIds,
      await loadBlockedInvocationDeliverySessionIds(
        input.tx,
        input.sourceKey,
        candidateSessionIds
      )
    );
    if (promotableSessionIds.length > 0) {
      return {
        sawAnyCandidate,
        promotableSessionIds,
        exhausted: false,
        scanCursor,
      };
    }
    scanCursor = pageSessionIds.at(-1) ?? scanCursor;
  }
  return { sawAnyCandidate, promotableSessionIds: [], exhausted, scanCursor };
}

async function settleCandidatelessScan(
  tx: Pick<
    Prisma.TransactionClient,
    "$executeRawUnsafe" | "agentComponentInvocationSyncCursor"
  >,
  input: {
    sourceKey: string;
    templateRevision: number;
    updatedAt: string;
    scan: PromotionScanResult;
  }
): Promise<void> {
  if (input.scan.exhausted) {
    await tx.$executeRawUnsafe(
      `INSERT INTO agent_component_invocation_sync_cursors
         (source_key, external_session_id, external_generation_id,
          source_sequence, updated_at)
       VALUES ($1, $2, $2, $3, $4)
       ON CONFLICT (source_key, external_session_id) DO UPDATE SET
         source_sequence = excluded.source_sequence,
         updated_at = excluded.updated_at
       WHERE agent_component_invocation_sync_cursors.source_sequence <
             excluded.source_sequence`,
      input.sourceKey,
      AGENT_COMPONENT_INVOCATION_SYNC_STATE_SESSION_ID,
      input.templateRevision,
      input.updatedAt
    );
    await tx.agentComponentInvocationSyncCursor.deleteMany({
      where: {
        sourceKey: input.sourceKey,
        externalSessionId: AGENT_COMPONENT_INVOCATION_SYNC_BACKFILL_SESSION_ID,
      },
    });
    return;
  }
  await tx.agentComponentInvocationSyncCursor.upsert({
    where: {
      sourceKey_externalSessionId: {
        sourceKey: input.sourceKey,
        externalSessionId: AGENT_COMPONENT_INVOCATION_SYNC_BACKFILL_SESSION_ID,
      },
    },
    create: {
      sourceKey: input.sourceKey,
      externalSessionId: AGENT_COMPONENT_INVOCATION_SYNC_BACKFILL_SESSION_ID,
      externalGenerationId: input.scan.scanCursor,
      sourceSequence: input.templateRevision,
      updatedAt: input.updatedAt,
    },
    update: {
      externalGenerationId: input.scan.scanCursor,
      sourceSequence: input.templateRevision,
      updatedAt: input.updatedAt,
    },
    select: { sourceKey: true, externalSessionId: true },
  });
}

async function releaseForeignOwnedDeliveryRows(
  prisma: InvocationPromotionPrismaHost,
  sourceKey: string,
  identity: SignedInUserIdentity
): Promise<void> {
  await prisma.write((client) =>
    client.$transaction(async (tx) => {
      const pendingSessions =
        await tx.agentComponentInvocationSyncOutbox.findMany({
          where: { sourceKey, status: OutboxStatus.Pending },
          select: { externalSessionId: true },
          distinct: ["externalSessionId"],
        });
      const foreign = await loadForeignOwnedInvocationSessionIds(
        tx,
        identity,
        pendingSessions.map((row) => row.externalSessionId)
      );
      if (foreign.length === 0) {
        return;
      }
      for (const chunk of chunkIds(foreign, INVOCATION_ID_BIND_CHUNK_SIZE)) {
        await tx.agentComponentInvocationSyncOutbox.deleteMany({
          where: {
            sourceKey,
            status: OutboxStatus.Pending,
            externalSessionId: { in: chunk },
          },
        });
      }
      for (const chunk of chunkIds(foreign, INVOCATION_ID_BIND_CHUNK_SIZE)) {
        await tx.agentComponentInvocationSyncCursor.deleteMany({
          where: { sourceKey, externalSessionId: { in: chunk } },
        });
      }
    })
  );
}
