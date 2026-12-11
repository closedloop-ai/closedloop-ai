import "server-only";

import {
  formatOperationId,
  type OperationKind,
  type OperationReceipt,
  OperationReceiptOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { v7 } from "uuid";
import { bindParameterChunkSize } from "@/app/agent-sessions/service/write-chunking";
import { chunksOf } from "@/lib/chunks-of";
import type { OperationReceiptRequest } from "./operation-receipt-request";

export type OperationReceiptWrite = {
  operationKind: OperationKind;
  outcome:
    | typeof OperationReceiptOutcome.Committed
    | typeof OperationReceiptOutcome.NoOp;
  targetArtifactId?: string;
  createdArtifactId?: string;
  versionNumber?: number;
  commentId?: string;
  linkId?: string;
  changedFields?: readonly string[];
  contentDigestBefore?: string;
  contentDigestAfter?: string;
};

export async function recordOperationReceipt(params: {
  tx: TransactionClient;
  request: OperationReceiptRequest | null;
  write: OperationReceiptWrite;
}): Promise<OperationReceipt | null> {
  const { tx, request, write } = params;
  if (!request) {
    return null;
  }
  const row = await tx.artifactOperationReceipt.create({
    data: receiptRowData(request, write),
    select: { id: true, outcome: true },
  });
  return { operationId: formatOperationId(row.id), outcome: row.outcome };
}

export async function recordOperationReceipts(params: {
  tx: TransactionClient;
  request: OperationReceiptRequest | null;
  writes: readonly OperationReceiptWrite[];
}): Promise<OperationReceipt[]> {
  const { tx, request, writes } = params;
  if (!request) {
    return [];
  }
  const recorded: OperationReceipt[] = [];
  for (const chunk of chunksOf(writes, RECEIPT_ROWS_PER_STATEMENT)) {
    const rows = await tx.artifactOperationReceipt.createManyAndReturn({
      data: chunk.map((write) => receiptRowData(request, write)),
      select: { id: true, outcome: true },
    });
    for (const row of rows) {
      recorded.push({
        operationId: formatOperationId(row.id),
        outcome: row.outcome,
      });
    }
  }
  return recorded;
}

export async function recordRejectedOperationReceipt(params: {
  request: OperationReceiptRequest | null;
  operationKind: OperationKind;
  targetArtifactId?: string;
  statusCode?: number;
}): Promise<void> {
  const { request, operationKind, targetArtifactId, statusCode } = params;
  if (
    request?.source !== OperationSource.Mcp ||
    request.clientCallId === undefined
  ) {
    return;
  }
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      INSERT INTO "artifact_operation_receipts" (
        "id", "organization_id", "principal_user_id", "api_key_id", "source",
        "operation_kind", "target_artifact_id", "outcome", "client_call_id",
        "request_fingerprint", "requested_at", "route", "rejected_status_code"
      ) VALUES (
        ${v7()}::uuid, ${request.organizationId}::uuid,
        ${request.principalUserId}::uuid, ${request.apiKeyId ?? null}::uuid,
        ${request.source}, ${operationKind}, ${targetArtifactId ?? null}::uuid,
        ${OperationReceiptOutcome.Rejected}, ${request.clientCallId},
        ${request.requestFingerprint ?? null}, ${request.requestedAt},
        ${request.route ?? null}, ${statusCode ?? null}
      )
      ON CONFLICT ("organization_id", "principal_user_id", "client_call_id")
        WHERE ((outcome = 'rejected'::text) AND (client_call_id IS NOT NULL))
        DO NOTHING
    `)
  );
}

const RECEIPT_ROW_BIND_PARAMETERS = 21;
export const RECEIPT_ROWS_PER_STATEMENT = bindParameterChunkSize(
  RECEIPT_ROW_BIND_PARAMETERS,
  0
);

function receiptRowData(
  request: OperationReceiptRequest,
  write: OperationReceiptWrite
) {
  return {
    organizationId: request.organizationId,
    principalUserId: request.principalUserId,
    apiKeyId: request.apiKeyId,
    source: request.source,
    operationKind: write.operationKind,
    targetArtifactId: write.targetArtifactId,
    outcome: write.outcome,
    createdArtifactId: write.createdArtifactId,
    versionNumber: write.versionNumber,
    commentId: write.commentId,
    linkId: write.linkId,
    changedFields: [...(write.changedFields ?? [])],
    contentDigestBefore: write.contentDigestBefore,
    contentDigestAfter: write.contentDigestAfter,
    clientCallId: request.clientCallId,
    requestFingerprint: request.requestFingerprint,
    requestedAt: request.requestedAt,
    committedAt: new Date(),
    route: request.route,
  };
}
