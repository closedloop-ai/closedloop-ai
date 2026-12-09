import {
  DocSyncRequestKind,
  Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import {
  type RevokeTarget,
  revokeTargetSchema,
} from "@repo/realtime-contract/internal";
import { apiKeysService } from "@/app/api-keys/service";
import {
  type DocSyncRequestClaim,
  enqueueDocSyncRequestTx,
} from "@/app/doc-sync/outbox/request-queue";
import { isUuid } from "@/lib/is-uuid";

export type RevokeClaim = DocSyncRequestClaim<typeof DocSyncRequestKind.REVOKE>;

export type RevokeRequestTarget = Exclude<RevokeTarget, { channel: unknown }>;

export type DeactivatedRevokeTarget = {
  organizationId: string;
  target: RevokeRequestTarget;
};

export function revokeSubjectKey(target: RevokeRequestTarget): string {
  return "userId" in target ? `user:${target.userId}` : `org:${target.orgId}`;
}

export function deactivateAndRecordRevokes(
  deactivate: () => Promise<readonly DeactivatedRevokeTarget[]>
): Promise<RevokeRequestTarget[]> {
  return withDb.tx(async (tx) => {
    const deactivated = await deactivate();
    for (const request of deactivated) {
      if ("userId" in request.target) {
        await apiKeysService.revokeAllForUser(
          request.organizationId,
          request.target.userId
        );
      }
      await enqueueRevokeTx(tx, request);
    }
    return deactivated.map(({ target }) => target);
  });
}

export async function enqueueRevokeTx(
  tx: TransactionClient,
  { organizationId, target }: DeactivatedRevokeTarget,
  now = new Date()
): Promise<void> {
  await enqueueDocSyncRequestTx(
    tx,
    {
      organizationId,
      kind: DocSyncRequestKind.REVOKE,
      subjectKey: revokeSubjectKey(target),
      artifactId: null,
      marksMode: null,
      revokeTarget: target,
      onConflictSet: [
        Prisma.sql`next_attempt_at = LEAST(
          doc_sync_requests.next_attempt_at,
          EXCLUDED.next_attempt_at
        )`,
      ],
    },
    now
  );
}

export function parseStoredRevokeTarget(
  stored: unknown
): RevokeRequestTarget | null {
  const parsed = revokeTargetSchema.safeParse(stored);
  if (!parsed.success) {
    return null;
  }
  const target = parsed.data;
  if ("userId" in target) {
    return isUuid(target.userId) ? target : null;
  }
  if ("orgId" in target) {
    return isUuid(target.orgId) ? target : null;
  }
  return null;
}
