import { MAX_SYNCED_OPERATION_CLAIMS } from "@repo/api/src/types/attribution-evidence";
import { OPERATION_EVIDENCE_MAX_CLAIM_BYTES } from "@repo/api/src/types/operation-claims";
import { AgentSessionSyncClass } from "../agent-sync/agent-session-sync-contract.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { sqliteEnqueueOutboxEntries } from "./sync-outbox-store.js";

const PAGE_SIZE = 100;

export async function reconcileOperationEvidenceReplay(
  prisma: DesktopPrisma,
  sourceKey: string,
  identity: SignedInUserIdentity,
  paging: boolean,
  unboundedPaging = false
): Promise<void> {
  const marker = JSON.stringify([
    identity.organizationId,
    identity.userId,
    OPERATION_EVIDENCE_REPLAY_RULE,
    ...(unboundedPaging ? ["unbounded"] : []),
  ]);
  const state = await prisma.client.syncState.findUnique({
    where: { sourceKey },
    select: { operationEvidenceReplayOwner: true },
  });
  if (
    !state ||
    state.operationEvidenceReplayOwner === (paging ? marker : null)
  ) {
    return;
  }
  if (paging) {
    let cursor = "";
    for (;;) {
      // ISS-14772: the owner clause is the negation of `isForeignOwnedSession`
      // (`util/user-identity.ts`), so the replay covers every session the lane
      // sends, an unowned one included, and never a foreign one.
      const page = await prisma.read((reader) =>
        reader.$queryRawUnsafe<{ id: string; replay: number }[]>(
          `SELECT page.id,
             CASE WHEN s.id IS NOT NULL
               AND (s.organization_id IS NULL OR s.user_id IS NULL
                 OR (s.organization_id = $2 AND s.user_id = $3))
               AND json_valid(page.claims)
               THEN length(CAST(page.claims AS BLOB)) > $4 OR json_array_length(page.claims) > $5
               ELSE 0 END AS replay
           FROM (
             SELECT session_id AS id, claims FROM session_operation_claims
             WHERE session_id > $1 ORDER BY session_id LIMIT $6
           ) page
           LEFT JOIN sessions s ON s.id = page.id
           ORDER BY page.id`,
          cursor,
          identity.organizationId,
          identity.userId,
          OPERATION_EVIDENCE_MAX_CLAIM_BYTES,
          MAX_SYNCED_OPERATION_CLAIMS,
          PAGE_SIZE
        )
      );
      const last = page.at(-1);
      if (!last) {
        break;
      }
      const replayed = page.filter((row) => Number(row.replay) === 1);
      if (replayed.length > 0) {
        await sqliteEnqueueOutboxEntries(
          prisma,
          sourceKey,
          replayed.map(({ id }) => ({
            externalSessionId: id,
            syncClass: AgentSessionSyncClass.Backfill,
          }))
        );
      }
      cursor = last.id;
    }
  }
  await prisma.write((writer) =>
    writer.syncState.updateMany({
      where: { sourceKey },
      data: { operationEvidenceReplayOwner: paging ? marker : null },
    })
  );
}

/**
 * ISS-14772: the replay rule the marker records. Builds that replayed owned
 * sessions only wrote `[organizationId, userId]`; a store that ran them holds
 * that marker, so this rule, which also covers unowned sessions, rescans it
 * once. The outbox upserts are idempotent.
 */
const OPERATION_EVIDENCE_REPLAY_RULE = 2;
