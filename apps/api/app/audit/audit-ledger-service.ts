import { createHash } from "node:crypto";
import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import {
  AUDIT_ACTOR_TYPES,
  AUDIT_EMPTY_CHAIN_HEAD,
  AUDIT_GENESIS_PREV_HASH,
  type AuditActorType,
  type AuditChainHead,
} from "@repo/api/src/types/audit";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { z } from "zod";

const HASH_FIELD_SEPARATOR = "";

export type AuditHashInput = {
  organizationId: string;
  seq: bigint;
  createdAt: Date;
  action: string;
  actorType: AuditActorType | string;
  actorId: string | null;
  objectType: string;
  objectId: string;
  detail: unknown;
  prevHash: string;
};

export type AuditAppendInput = {
  organizationId: string;
  action: string;
  actorType: AuditActorType;
  actorId: string | null;
  objectType: string;
  objectId: string;
  detail: Prisma.InputJsonValue;
};

export type AuditEntryRow = {
  organizationId: string;
  seq: bigint;
  hash: string;
  prevHash: string;
  action: string;
  actorType: AuditActorType | string;
  actorId: string | null;
  objectType: string;
  objectId: string;
  detail: unknown;
  createdAt: Date;
};

export type VerifyChainResult =
  | { ok: true }
  | { ok: false; brokenAtSeq: bigint; reason: VerifyBreakReason };

export const VerifyBreakReason = {
  HashMismatch: "hash_mismatch",
  BrokenLink: "broken_link",
  SequenceGap: "sequence_gap",
} as const;

export type VerifyBreakReason =
  (typeof VerifyBreakReason)[keyof typeof VerifyBreakReason];

export function canonicalJson(value: unknown): string {
  return stableStringify(value);
}

export function computeHash(input: AuditHashInput): string {
  const fields = [
    input.organizationId,
    input.seq.toString(),
    input.createdAt.toISOString(),
    input.action,
    input.actorType,
    input.actorId ?? "",
    input.objectType,
    input.objectId,
    canonicalJson(input.detail),
    input.prevHash,
  ];
  return createHash("sha256")
    .update(fields.join(HASH_FIELD_SEPARATOR), "utf8")
    .digest("hex");
}

export function verifyChainRows(
  rows: readonly AuditEntryRow[]
): VerifyChainResult {
  let expectedSeq = 1n;
  let expectedPrevHash = AUDIT_GENESIS_PREV_HASH;
  for (const row of rows) {
    if (row.seq !== expectedSeq) {
      return {
        ok: false,
        brokenAtSeq: row.seq,
        reason: VerifyBreakReason.SequenceGap,
      };
    }
    if (row.prevHash !== expectedPrevHash) {
      return {
        ok: false,
        brokenAtSeq: row.seq,
        reason: VerifyBreakReason.BrokenLink,
      };
    }
    const recomputed = computeHash({
      organizationId: row.organizationId,
      seq: row.seq,
      createdAt: row.createdAt,
      action: row.action,
      actorType: row.actorType,
      actorId: row.actorId,
      objectType: row.objectType,
      objectId: row.objectId,
      detail: row.detail,
      prevHash: row.prevHash,
    });
    if (recomputed !== row.hash) {
      return {
        ok: false,
        brokenAtSeq: row.seq,
        reason: VerifyBreakReason.HashMismatch,
      };
    }
    expectedSeq += 1n;
    expectedPrevHash = row.hash;
  }
  return { ok: true };
}

type AuditEntryDbRow = {
  organization_id: string;
  seq: bigint;
  hash: string;
  prev_hash: string;
  action: string;
  actor_type: string;
  actor_id: string | null;
  object_type: string;
  object_id: string;
  detail: unknown;
  created_at: Date;
};

const actorTypeSchema = z.enum(AUDIT_ACTOR_TYPES);

function narrowActorType(actorType: string): AuditActorType | string {
  const parsed = actorTypeSchema.safeParse(actorType);
  return parsed.success ? parsed.data : actorType;
}

function toAuditEntryRow(row: AuditEntryDbRow): AuditEntryRow {
  return {
    organizationId: row.organization_id,
    seq: row.seq,
    hash: row.hash,
    prevHash: row.prev_hash,
    action: row.action,
    actorType: narrowActorType(row.actor_type),
    actorId: row.actor_id,
    objectType: row.object_type,
    objectId: row.object_id,
    detail: row.detail,
    createdAt: row.created_at,
  };
}

const AUDIT_APPEND_TRANSACTION_TIMEOUT_MS = 30_000;
const AUDIT_APPEND_TRANSACTION_MAX_WAIT_MS = 5000;

const auditAppendTxOptions = {
  maxWait: AUDIT_APPEND_TRANSACTION_MAX_WAIT_MS,
  timeout: AUDIT_APPEND_TRANSACTION_TIMEOUT_MS,
} as const;

export const auditLedgerService = {
  canonicalJson,
  computeHash,
  verifyChainRows,

  async verifyChain(organizationId: string): Promise<VerifyChainResult> {
    const rows = await withDb((db) =>
      db.$queryRaw<AuditEntryDbRow[]>(Prisma.sql`
        SELECT
          "organization_id",
          "seq",
          "hash",
          "prev_hash",
          "action",
          "actor_type",
          "actor_id",
          "object_type",
          "object_id",
          "detail",
          "created_at"
        FROM "audit_entries"
        WHERE "organization_id" = ${organizationId}::uuid
        ORDER BY "seq" ASC
      `)
    );
    return verifyChainRows(rows.map(toAuditEntryRow));
  },

  async readHead(organizationId: string): Promise<AuditChainHead> {
    const rows = await withDb((db) =>
      db.$queryRaw<{ seq: bigint; hash: string }[]>(Prisma.sql`
        SELECT "seq", "hash"
        FROM "audit_entries"
        WHERE "organization_id" = ${organizationId}::uuid
        ORDER BY "seq" DESC
        LIMIT 1
      `)
    );
    const head = rows[0];
    if (!head) {
      return { ...AUDIT_EMPTY_CHAIN_HEAD };
    }
    return { seq: head.seq.toString(), hash: head.hash };
  },

  append(input: AuditAppendInput): Promise<AuditChainHead> {
    return withDb.tx((tx) => appendWithinTx(tx, input), auditAppendTxOptions);
  },

  appendClaimingOutbox(
    outboxId: string,
    input: AuditAppendInput,
    maxAttempts: number
  ): Promise<{ claimed: boolean; head?: AuditChainHead }> {
    return withDb.tx(async (tx) => {
      const claimed = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`
          DELETE FROM "audit_outbox"
          WHERE "id" = ${outboxId}::uuid AND "attempts" < ${maxAttempts}
          RETURNING "id"
        `
      );
      if (claimed.length === 0) {
        return { claimed: false };
      }
      const head = await appendWithinTx(tx, input);
      return { claimed: true, head };
    }, auditAppendTxOptions);
  },
} as const;

async function appendWithinTx(
  tx: TransactionClient,
  input: AuditAppendInput
): Promise<AuditChainHead> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`audit:${input.organizationId}`}))`;

  const headRows = await tx.$queryRaw<{ seq: bigint; hash: string }[]>(
    Prisma.sql`
      SELECT "seq", "hash"
      FROM "audit_entries"
      WHERE "organization_id" = ${input.organizationId}::uuid
      ORDER BY "seq" DESC
      LIMIT 1
    `
  );
  const head = headRows[0];
  const seq = head ? head.seq + 1n : 1n;
  const prevHash = head ? head.hash : AUDIT_GENESIS_PREV_HASH;
  const createdAt = new Date();
  const hash = computeHash({
    organizationId: input.organizationId,
    seq,
    createdAt,
    action: input.action,
    actorType: input.actorType,
    actorId: input.actorId,
    objectType: input.objectType,
    objectId: input.objectId,
    detail: input.detail,
    prevHash,
  });

  await tx.auditEntry.create({
    data: {
      organizationId: input.organizationId,
      seq,
      hash,
      prevHash,
      action: input.action,
      actorType: input.actorType,
      actorId: input.actorId,
      objectType: input.objectType,
      objectId: input.objectId,
      detail: input.detail,
      createdAt,
    },
    select: { organizationId: true, seq: true },
  });

  return { seq: seq.toString(), hash };
}
