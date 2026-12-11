import "server-only";

import {
  type OperationKind,
  type OperationReceipt,
  parseOperationId,
} from "@repo/api/src/types/attribution-evidence";
import { type TransactionClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import type { NextRequest } from "next/server";
import { runWithAttributionEvidenceGate } from "@/lib/attribution-evidence-gate-scope";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import type {
  AuthContext,
  AuthenticatedJsonResponse,
  RouteContext,
} from "@/lib/auth/with-auth";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { bindAwaitingClaimForReceipt } from "./bind-awaiting-claim";
import {
  type OperationReceiptRequest,
  readOperationReceiptRequest,
  receiptRouteTemplate,
} from "./operation-receipt-request";
import {
  type OperationReceiptWrite,
  recordOperationReceipt,
  recordOperationReceipts,
  recordRejectedOperationReceipt,
} from "./operation-receipt-writer";

export const OPERATION_RECEIPT_WRITE_FAILED_EVENT =
  "operation_receipt_write_failed" as const;

export const OPERATION_RECEIPT_BIND_FAILED_EVENT =
  "operation_receipt_bind_failed" as const;

export type OperationReceiptRecorder = {
  record: (
    tx: TransactionClient,
    write: OperationReceiptWrite
  ) => Promise<void>;
  recordMany: (
    tx: TransactionClient,
    writes: readonly OperationReceiptWrite[]
  ) => Promise<void>;
  recordStandalone: (write: OperationReceiptWrite) => Promise<void>;
  rejected: (
    operationKind: OperationKind,
    targetArtifactId?: string,
    statusCode?: number
  ) => Promise<void>;
  settle: () => Promise<void>;
  whenRecording: <T>(
    record: RecordWriteInTransaction<T>
  ) => RecordWriteInTransaction<T> | undefined;
  readonly receipt: OperationReceipt | undefined;
  readonly active: boolean;
};

export async function createOperationReceiptRecorder(
  context: AuthContext,
  request: Request,
  routeParams: Readonly<Record<string, string | string[] | undefined>>
): Promise<OperationReceiptRecorder> {
  const receiptRequest = readOperationReceiptRequest(context, request);
  if (!receiptRequest) {
    return createRecorderForRequest(null);
  }
  const enabled = await isAttributionEvidenceEnabledForOrganization(
    receiptRequest.organizationId
  );
  return createRecorderForRequest(
    enabled
      ? {
          ...receiptRequest,
          route: receiptRouteTemplate(request, routeParams),
        }
      : null
  );
}

export function createRecorderForRequest(
  receiptRequest: OperationReceiptRequest | null
): OperationReceiptRecorder {
  let receipt: OperationReceipt | undefined;
  const recorded: OperationReceipt[] = [];
  const remember = (written: OperationReceipt | null) => {
    receipt = written ?? undefined;
    if (written) {
      recorded.push(written);
    }
  };
  return {
    async record(tx, write) {
      remember(
        await recordOperationReceipt({
          tx,
          request: receiptRequest,
          write,
        })
      );
    },
    async recordMany(tx, writes) {
      for (const written of await recordOperationReceipts({
        tx,
        request: receiptRequest,
        writes,
      })) {
        remember(written);
      }
    },
    async recordStandalone(write) {
      if (!receiptRequest) {
        return;
      }
      try {
        remember(
          await withDb.tx((tx) =>
            recordOperationReceipt({ tx, request: receiptRequest, write })
          )
        );
      } catch (error) {
        log.warn(OPERATION_RECEIPT_WRITE_FAILED_EVENT, {
          operationKind: write.operationKind,
          targetArtifactId: write.targetArtifactId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
    async settle() {
      if (!(receiptRequest && canBindAwaitingClaim(receiptRequest))) {
        return;
      }
      for (const written of recorded) {
        const receiptId = parseOperationId(written.operationId);
        if (receiptId) {
          await bindReceipt(receiptId, receiptRequest.organizationId);
        }
      }
    },
    async rejected(operationKind, targetArtifactId, statusCode) {
      try {
        await recordRejectedOperationReceipt({
          request: receiptRequest,
          operationKind,
          targetArtifactId,
          statusCode,
        });
      } catch (error) {
        log.warn(OPERATION_RECEIPT_WRITE_FAILED_EVENT, {
          operationKind,
          targetArtifactId,
          statusCode,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
    whenRecording: (record) => (receiptRequest ? record : undefined),
    get receipt() {
      return receipt;
    },
    active: receiptRequest !== null,
  };
}

export function withOperationReceipt<T extends object>(
  body: T,
  recorder: OperationReceiptRecorder
): T & { operationReceipt?: OperationReceipt } {
  return recorder.receipt
    ? { ...body, operationReceipt: recorder.receipt }
    : body;
}

export async function recordRejectionForClientError(
  response: Response,
  recorder: OperationReceiptRecorder,
  operationKind: OperationKind,
  targetArtifactId?: string
): Promise<void> {
  if (recorder.receipt) {
    return;
  }
  if (response.status >= 400 && response.status < 500) {
    await recorder.rejected(operationKind, targetArtifactId, response.status);
  }
}

export function withOperationReceipts<TResponse, TRoute extends string>(
  operationKind: OperationKind,
  handler: (
    auth: AuthContext,
    request: NextRequest,
    params: RouteContext<TRoute>["params"],
    receipts: OperationReceiptRecorder
  ) => Promise<AuthenticatedJsonResponse<TResponse>>
): (
  auth: AuthContext,
  request: NextRequest,
  params: RouteContext<TRoute>["params"]
) => Promise<AuthenticatedJsonResponse<TResponse>> {
  return (auth, request, params) =>
    runWithAttributionEvidenceGate(async () => {
      const receipts = await createOperationReceiptRecorder(
        auth,
        request,
        (await params) ?? {}
      );
      const response = await handler(auth, request, params, receipts);
      await recordRejectionForClientError(response, receipts, operationKind);
      await receipts.settle();
      return response;
    });
}

function canBindAwaitingClaim(request: OperationReceiptRequest): boolean {
  return (
    request.clientCallId !== undefined ||
    request.requestFingerprint !== undefined
  );
}

async function bindReceipt(
  receiptId: string,
  organizationId: string
): Promise<void> {
  try {
    await bindAwaitingClaimForReceipt(receiptId, organizationId);
  } catch (error) {
    log.warn(OPERATION_RECEIPT_BIND_FAILED_EVENT, {
      receiptId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
