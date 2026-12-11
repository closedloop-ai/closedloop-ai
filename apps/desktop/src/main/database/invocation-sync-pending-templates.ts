import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { Prisma } from "./generated/client.js";
import { chunkIds } from "./synced-session-hydration-plan.js";

export type RawQueryClient = {
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
};

export type PendingInvocationTemplate = {
  external_session_id: string;
};

export const NO_DELIVERY_TARGET_SOURCE_KEY = "";

export function loadPendingInvocationTemplates(
  tx: RawQueryClient,
  targetSourceKey: string,
  templateSourceKey: string,
  afterSessionId: string,
  limit: number,
  ownerIdentity: SignedInUserIdentity | null = null
): Promise<PendingInvocationTemplate[]> {
  const fixedValues = [
    targetSourceKey,
    templateSourceKey,
    afterSessionId,
    OutboxStatus.Pending,
    limit,
  ];
  const userIdParam = `$${fixedValues.length + 1}`;
  const organizationIdParam = `$${fixedValues.length + 2}`;
  const ownerClause =
    ownerIdentity === null
      ? ""
      : `AND NOT (parent.user_id IS NOT NULL
                  AND parent.organization_id IS NOT NULL
                  AND (parent.user_id <> ${userIdParam} OR parent.organization_id <> ${organizationIdParam}))`;
  const ownerValues =
    ownerIdentity === null
      ? []
      : [ownerIdentity.userId, ownerIdentity.organizationId];
  return tx.$queryRawUnsafe<PendingInvocationTemplate[]>(
    `SELECT template.external_session_id
       FROM agent_component_invocation_sync_cursors template
       JOIN sessions parent ON parent.id = template.external_session_id
       LEFT JOIN agent_component_invocation_sync_cursors target
         ON target.source_key = $1
        AND target.external_session_id = template.external_session_id
      WHERE template.source_key = $2
        AND template.external_session_id > $3
        AND (target.source_sequence IS NULL OR
             target.source_sequence < template.source_sequence)
        AND EXISTS (
          SELECT 1
            FROM agent_component_invocation_sync_outbox outbox
           WHERE outbox.source_key = $2
             AND outbox.external_session_id = template.external_session_id
             AND outbox.external_generation_id = template.external_generation_id
             AND outbox.status = $4
        )
        ${ownerClause}
      ORDER BY template.external_session_id
      LIMIT $5`,
    ...fixedValues,
    ...ownerValues
  );
}

export const MAX_PENDING_INVOCATION_DELIVERY_PARTS = 500;

export const INVOCATION_ID_BIND_CHUNK_SIZE = 400;

export async function loadBlockedInvocationDeliverySessionIds(
  tx: RawQueryClient,
  targetSourceKey: string,
  candidateSessionIds: readonly string[]
): Promise<string[]> {
  if (candidateSessionIds.length === 0) {
    return [];
  }
  const placeholders = candidateSessionIds
    .map((_, index) => `$${index + 3}`)
    .join(", ");
  const rows = await tx.$queryRawUnsafe<{ external_session_id: string }[]>(
    `SELECT DISTINCT external_session_id
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1
        AND status = $2
        AND external_session_id IN (${placeholders})`,
    targetSourceKey,
    OutboxStatus.Pending,
    ...candidateSessionIds
  );
  return rows.map((row) => row.external_session_id);
}

export function selectPromotableInvocationSessions(
  candidateSessionIds: readonly string[],
  blockedSessionIds: readonly string[]
): string[] {
  const blocked = new Set(blockedSessionIds);
  return candidateSessionIds.filter((sessionId) => !blocked.has(sessionId));
}

export async function loadForeignOwnedInvocationSessionIds(
  tx: Pick<Prisma.TransactionClient, "session">,
  identity: { userId: string; organizationId: string },
  candidateSessionIds: readonly string[]
): Promise<string[]> {
  if (candidateSessionIds.length === 0) {
    return [];
  }
  const foreign: string[] = [];
  for (const chunk of chunkIds(
    [...candidateSessionIds],
    INVOCATION_ID_BIND_CHUNK_SIZE
  )) {
    const rows = await tx.session.findMany({
      where: {
        id: { in: chunk },
        userId: { not: null },
        organizationId: { not: null },
        NOT: {
          userId: identity.userId,
          organizationId: identity.organizationId,
        },
      },
      select: { id: true },
    });
    foreign.push(...rows.map((row) => row.id));
  }
  return foreign;
}

export async function loadInvocationTemplatePartCounts(
  tx: RawQueryClient,
  templateSourceKey: string,
  candidateSessionIds: readonly string[]
): Promise<Map<string, number>> {
  if (candidateSessionIds.length === 0) {
    return new Map();
  }
  const placeholders = candidateSessionIds
    .map((_, index) => `$${index + 3}`)
    .join(", ");
  const rows = await tx.$queryRawUnsafe<
    { external_session_id: string; part_count: number | bigint }[]
  >(
    `SELECT outbox.external_session_id, COUNT(*) AS part_count
       FROM agent_component_invocation_sync_outbox outbox
       JOIN agent_component_invocation_sync_cursors template
         ON template.source_key = $1
        AND template.external_session_id = outbox.external_session_id
        AND template.external_generation_id = outbox.external_generation_id
      WHERE outbox.source_key = $1
        AND outbox.status = $2
        AND outbox.external_session_id IN (${placeholders})
      GROUP BY outbox.external_session_id`,
    templateSourceKey,
    OutboxStatus.Pending,
    ...candidateSessionIds
  );
  return new Map(
    rows.map((row) => [row.external_session_id, Number(row.part_count)])
  );
}

export function selectSessionsWithinPartBudget(
  sessionIds: readonly string[],
  partCountBySession: ReadonlyMap<string, number>,
  remainingPartBudget: number
): string[] {
  const admitted: string[] = [];
  let usedParts = 0;
  for (const sessionId of sessionIds) {
    const parts = partCountBySession.get(sessionId) ?? 0;
    if (usedParts + parts > remainingPartBudget) {
      if (
        admitted.length === 0 &&
        parts > MAX_PENDING_INVOCATION_DELIVERY_PARTS
      ) {
        admitted.push(sessionId);
      }
      break;
    }
    admitted.push(sessionId);
    usedParts += parts;
  }
  return admitted;
}
