import {
  type CommentReanchorMode,
  DocSyncRequestKind,
  Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { v7 as uuidv7 } from "uuid";

type DocSyncRequestClaimFence = {
  id: string;
  organizationId: string;
  attempts: number;
  claimGeneration: number;
};

type DocSyncRequestClaimByKind = {
  [DocSyncRequestKind.PUBLISH_LATEST]: DocSyncRequestClaimFence & {
    kind: typeof DocSyncRequestKind.PUBLISH_LATEST;
    artifactId: string;
    mode: null;
  };
  [DocSyncRequestKind.COMMENT_MARKS]: DocSyncRequestClaimFence & {
    kind: typeof DocSyncRequestKind.COMMENT_MARKS;
    artifactId: string;
    mode: CommentReanchorMode;
    removeClosedMarks: boolean;
  };
  [DocSyncRequestKind.DELETE_DOCUMENT]: DocSyncRequestClaimFence & {
    kind: typeof DocSyncRequestKind.DELETE_DOCUMENT;
    artifactId: null;
    mode: null;
    slug: string;
  };
  [DocSyncRequestKind.REVOKE]: DocSyncRequestClaimFence & {
    kind: typeof DocSyncRequestKind.REVOKE;
    artifactId: null;
    mode: null;
    revokeTarget: unknown;
  };
};

export type DocSyncRequestClaim<
  K extends DocSyncRequestKind = DocSyncRequestKind,
> = DocSyncRequestClaimByKind[K] & { kind: K };

export const DocSyncRequestSettlement = {
  Settled: "settled",
  StaleClaim: "stale_claim",
} as const;
export type DocSyncRequestSettlement =
  (typeof DocSyncRequestSettlement)[keyof typeof DocSyncRequestSettlement];

export async function claimDueDocSyncRequests<K extends DocSyncRequestKind>(
  limit: number,
  options: {
    kinds: readonly K[];
    artifactId?: string;
    subjectKey?: string;
    now?: Date;
  }
): Promise<DocSyncRequestClaim<K>[]> {
  if (options.kinds.length === 0) {
    return [];
  }
  const now = options.now ?? new Date();
  const staleClaimBefore = new Date(
    now.getTime() - DOC_SYNC_REQUEST_CLAIM_LEASE_MS
  );
  const boundedLimit = Math.min(
    DOC_SYNC_REQUEST_MAX_CLAIM_BATCH,
    Math.max(1, limit)
  );
  const kinds = Prisma.join(
    options.kinds.map(
      (kind) => Prisma.sql`CAST(${kind} AS "DocSyncRequestKind")`
    )
  );
  const artifactFilter =
    options.artifactId === undefined
      ? Prisma.empty
      : Prisma.sql`AND requests.artifact_id = CAST(${options.artifactId} AS UUID)`;
  const subjectFilter =
    options.subjectKey === undefined
      ? Prisma.empty
      : Prisma.sql`AND requests.subject_key = ${options.subjectKey}`;
  return await withDb((db) =>
    db.$queryRaw<DocSyncRequestClaim<K>[]>(Prisma.sql`
      WITH candidate AS (
        SELECT requests.id, requests.claim_generation
        FROM doc_sync_requests requests
        WHERE requests.kind IN (${kinds})
          AND (
            (requests.claimed_at IS NULL AND requests.next_attempt_at <= ${now})
            OR requests.claimed_at <= ${staleClaimBefore}
          )
          AND NOT (
            requests.kind = CAST(${DocSyncRequestKind.COMMENT_MARKS} AS "DocSyncRequestKind")
            AND EXISTS (
              SELECT 1
              FROM doc_sync_requests publish
              WHERE publish.kind = CAST(${DocSyncRequestKind.PUBLISH_LATEST} AS "DocSyncRequestKind")
                AND publish.subject_key = requests.subject_key
            )
          )
          ${artifactFilter}
          ${subjectFilter}
        ORDER BY requests.next_attempt_at ASC, requests.created_at ASC, requests.id ASC
        LIMIT ${boundedLimit}
        FOR UPDATE OF requests SKIP LOCKED
      ),
      claimed AS (
        UPDATE doc_sync_requests requests
        SET attempts = requests.attempts + 1,
            claimed_at = ${now},
            claim_generation = requests.claim_generation + 1,
            updated_at = ${now}
        FROM candidate
        WHERE requests.id = candidate.id
          AND requests.claim_generation = candidate.claim_generation
        RETURNING
          requests.id,
          requests.organization_id AS "organizationId",
          requests.kind,
          requests.artifact_id AS "artifactId",
          requests.marks_mode AS mode,
          requests.remove_closed_marks AS "removeClosedMarks",
          requests.slug,
          requests.revoke_target AS "revokeTarget",
          requests.attempts,
          requests.claim_generation AS "claimGeneration",
          requests.next_attempt_at AS "dueAt",
          requests.created_at AS "createdAt"
      )
      -- RETURNING keeps no order, so the claims are sorted again: a drain
      -- works them oldest due first, and a deadline releases the newest.
      SELECT id, "organizationId", kind, "artifactId", mode,
        "removeClosedMarks", slug, "revokeTarget", attempts, "claimGeneration"
      FROM claimed
      ORDER BY "dueAt" ASC, "createdAt" ASC, id ASC
    `)
  );
}

export async function settleDocSyncRequest(
  claim: DocSyncRequestClaimFence
): Promise<DocSyncRequestSettlement> {
  const count = await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      DELETE FROM doc_sync_requests
      WHERE id = CAST(${claim.id} AS UUID)
        AND claim_generation = ${claim.claimGeneration}
    `)
  );
  return count === 1
    ? DocSyncRequestSettlement.Settled
    : DocSyncRequestSettlement.StaleClaim;
}

export async function rescheduleDocSyncRequest(
  claim: DocSyncRequestClaimFence,
  errorCode: string,
  now = new Date()
): Promise<DocSyncRequestSettlement> {
  const nextAttemptAt = new Date(
    now.getTime() + docSyncRequestBackoffMs(claim.attempts)
  );
  const count = await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE doc_sync_requests
      SET claimed_at = NULL,
          next_attempt_at = ${nextAttemptAt},
          last_error_code = ${errorCode.slice(0, DOC_SYNC_REQUEST_ERROR_CODE_MAX_LENGTH)},
          updated_at = ${now}
      WHERE id = CAST(${claim.id} AS UUID)
        AND claim_generation = ${claim.claimGeneration}
    `)
  );
  return count === 1
    ? DocSyncRequestSettlement.Settled
    : DocSyncRequestSettlement.StaleClaim;
}

export async function releaseDocSyncRequestClaims(
  claims: readonly DocSyncRequestClaimFence[],
  now = new Date()
): Promise<number> {
  if (claims.length === 0) {
    return 0;
  }
  const exactClaims = Prisma.join(
    claims.map(
      (claim) =>
        Prisma.sql`(CAST(${claim.id} AS UUID), ${claim.claimGeneration})`
    )
  );
  return await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE doc_sync_requests
      SET claimed_at = NULL,
          attempts = GREATEST(attempts - 1, 0),
          updated_at = ${now}
      WHERE (id, claim_generation) IN (${exactClaims})
    `)
  );
}

export async function lockDocSyncRequestClaimTx(
  tx: TransactionClient,
  claim: DocSyncRequestClaimFence
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id
    FROM doc_sync_requests
    WHERE id = CAST(${claim.id} AS UUID)
      AND claim_generation = ${claim.claimGeneration}
    FOR SHARE
  `);
  return rows.length === 1;
}

export function docSyncRequestBackoffMs(attempts: number): number {
  return Math.min(
    DOC_SYNC_REQUEST_MAX_BACKOFF_MS,
    DOC_SYNC_REQUEST_BASE_BACKOFF_MS * 2 ** Math.max(0, attempts)
  );
}

export const DOC_SYNC_REQUEST_BASE_BACKOFF_MS = 60_000;
export const DOC_SYNC_REQUEST_MAX_BACKOFF_MS = 3_600_000;
export const DOC_SYNC_REQUEST_CLAIM_LEASE_MS = 15 * 60_000;
export const DOC_SYNC_REQUEST_MAX_CLAIM_BATCH = 50;
const DOC_SYNC_REQUEST_ERROR_CODE_MAX_LENGTH = 64;

export async function enqueueDocSyncRequestTx(
  tx: TransactionClient,
  input: {
    organizationId: string;
    kind: DocSyncRequestKind;
    subjectKey: string;
    artifactId: string | null;
    marksMode: CommentReanchorMode | null;
    removeClosedMarks?: boolean;
    revokeTarget?: Prisma.InputJsonObject;
    onConflictSet?: readonly Prisma.Sql[];
    notBefore?: Date;
  },
  now = new Date()
): Promise<void> {
  const deferExisting =
    input.notBefore === undefined
      ? []
      : [
          Prisma.sql`next_attempt_at = GREATEST(
            doc_sync_requests.next_attempt_at,
            EXCLUDED.next_attempt_at
          )`,
        ];
  const onConflictSet = Prisma.join(
    [
      ...(input.onConflictSet ?? []),
      ...deferExisting,
      Prisma.sql`claimed_at = NULL`,
      Prisma.sql`claim_generation = doc_sync_requests.claim_generation + 1`,
      Prisma.sql`updated_at = ${now}`,
    ],
    ",\n      "
  );
  const revokeTarget =
    input.revokeTarget === undefined
      ? null
      : JSON.stringify(input.revokeTarget);
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO doc_sync_requests (
      id, organization_id, kind, subject_key, artifact_id, marks_mode,
      remove_closed_marks, revoke_target, next_attempt_at, created_at,
      updated_at
    )
    VALUES (
      CAST(${uuidv7()} AS UUID),
      CAST(${input.organizationId} AS UUID),
      CAST(${input.kind} AS "DocSyncRequestKind"),
      ${input.subjectKey},
      CAST(${input.artifactId} AS UUID),
      CAST(${input.marksMode} AS "CommentReanchorMode"),
      ${input.removeClosedMarks ?? false},
      CAST(${revokeTarget} AS JSONB),
      ${input.notBefore ?? now},
      ${now},
      ${now}
    )
    ON CONFLICT (kind, subject_key) DO UPDATE SET
      ${onConflictSet}
  `);
}
