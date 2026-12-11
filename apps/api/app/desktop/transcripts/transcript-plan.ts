import {
  S3_MIN_MULTIPART_PART_BYTES,
  TRANSCRIPT_UPLOAD_PART_BYTES,
} from "@repo/api/src/types/desktop-transcripts";

const SUBAGENT_FILE_KEY_PREFIX = "subagent:";

export function resolveTranscriptObjectKey(params: {
  organizationId: string;
  computeTargetId: string;
  externalSessionId: string;
  fileKey: string;
}): string {
  const base = `${params.organizationId}/${params.computeTargetId}/${params.externalSessionId}`;
  if (params.fileKey === "main") {
    return `${base}.jsonl`;
  }
  const fileId = params.fileKey.slice(SUBAGENT_FILE_KEY_PREFIX.length);
  return `${base}/subagent/${fileId}.jsonl`;
}

export type PlannedPutPart = {
  partNumber: number;
  offset: number;
  byteLength: number;
};

export type SyncPlanDecision =
  | { mode: "fullPut" }
  | { mode: "multipartFresh"; parts: PlannedPutPart[] }
  | {
      mode: "multipartAppend";
      copyByteLength: number;
      parts: PlannedPutPart[];
    };

function splitRange(
  start: number,
  end: number,
  partSize: number,
  firstPartNumber: number
): PlannedPutPart[] {
  const parts: PlannedPutPart[] = [];
  let offset = start;
  let partNumber = firstPartNumber;
  while (offset < end) {
    const byteLength = Math.min(partSize, end - offset);
    parts.push({ partNumber, offset, byteLength });
    offset += byteLength;
    partNumber += 1;
  }
  return parts;
}

export function decideSyncPlan(params: {
  planEndOffset: number;
  syncedOffset: number;
  prefixConsistent: boolean;
  partSize?: number;
}): SyncPlanDecision {
  const partSize = params.partSize ?? TRANSCRIPT_UPLOAD_PART_BYTES;
  const canAppend =
    params.prefixConsistent &&
    params.syncedOffset >= S3_MIN_MULTIPART_PART_BYTES &&
    params.planEndOffset > params.syncedOffset;

  if (canAppend) {
    return {
      mode: "multipartAppend",
      copyByteLength: params.syncedOffset,
      parts: splitRange(params.syncedOffset, params.planEndOffset, partSize, 2),
    };
  }

  if (params.planEndOffset <= partSize) {
    return { mode: "fullPut" };
  }
  return {
    mode: "multipartFresh",
    parts: splitRange(0, params.planEndOffset, partSize, 1),
  };
}
