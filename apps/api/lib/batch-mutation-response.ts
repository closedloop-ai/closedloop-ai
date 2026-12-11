import { SpanErrorSource } from "@closedloop-ai/telemetry-contract/span";
import {
  BatchItemFailureCode,
  type BatchItemResult,
  type BatchMutationResponse,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import type { ApiResult } from "@repo/api/src/types/common";
import { log } from "@repo/observability/log";
import type { NextResponse } from "next/server";
import { recordRequestErrorCause } from "@/lib/observability/request-span-attribution";
import { scheduleLogFlush, successResponse } from "@/lib/route-utils";

const MISSING_RESULT_ID_SAMPLE_SIZE = 10;

export function batchMutationResponse(
  results: BatchItemResult[],
  transactionId?: string
): NextResponse<ApiResult<BatchMutationResponse>> {
  return successResponse<BatchMutationResponse>({
    results,
    ...(transactionId === undefined ? {} : { transactionId }),
  });
}

export function orderBatchResults(
  requestedIds: readonly string[],
  resultsById: ReadonlyMap<string, BatchItemResult>
): BatchItemResult[] {
  const ordered: BatchItemResult[] = [];
  const missingIds: string[] = [];
  for (const id of new Set(requestedIds)) {
    const result = resultsById.get(id);
    if (result) {
      ordered.push(result);
    } else {
      missingIds.push(id);
      ordered.push(batchItemFailed(id, BatchItemFailureCode.OutcomeUnknown));
    }
  }
  if (missingIds.length > 0) {
    reportMissingBatchResults(missingIds);
  }
  return ordered;
}

function reportMissingBatchResults(missingIds: readonly string[]): void {
  const error = new Error(
    "Batch mutation produced no result for one or more requested ids"
  );
  log.error(error.message, {
    error,
    missingIdCount: missingIds.length,
    missingIdSample: missingIds.slice(0, MISSING_RESULT_ID_SAMPLE_SIZE),
  });
  recordRequestErrorCause(error, SpanErrorSource.RouteHandler);
  scheduleLogFlush();
}

export function batchResultsByFound(
  requestedIds: readonly string[],
  foundIds: ReadonlySet<string>,
  normalizeId: (id: string) => string = (id) => id
): Map<string, BatchItemResult> {
  const results = new Map<string, BatchItemResult>();
  const normalizedFoundIds = new Set([...foundIds].map(normalizeId));
  for (const id of requestedIds) {
    results.set(
      id,
      normalizedFoundIds.has(normalizeId(id))
        ? batchItemApplied(id)
        : batchItemFailed(id, BatchItemFailureCode.ArtifactsNotFound)
    );
  }
  return results;
}
