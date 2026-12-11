import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import {
  countProjected,
  INDEX_KEY_MAX_BYTES,
  INDEX_KEY_PROJECTED_METRIC,
  projectIndexKey,
} from "@/lib/index-key-projection";
import {
  IndexKeyProjectionEmissionGate,
  IndexKeyProjectionReason,
} from "@/lib/index-key-projection-telemetry";

export type TranscriptFileIdentity = {
  computeTargetId: string;
  externalSessionId: string;
  fileKey: string;
};

export type ProjectedTranscriptIdentity = TranscriptFileIdentity & {
  projectedCount: number;
};

const S3_OBJECT_KEY_MAX_BYTES = 1024;

const TRANSCRIPT_OBJECT_KEY_OVERHEAD_BYTES = 36 + 1 + 36 + 1 + 10 + 6;

const SUBAGENT_FILE_KEY_PREFIX_BYTES = "subagent:".length;

export const TRANSCRIPT_FILE_KEY_MAX_BYTES =
  S3_OBJECT_KEY_MAX_BYTES +
  SUBAGENT_FILE_KEY_PREFIX_BYTES -
  TRANSCRIPT_OBJECT_KEY_OVERHEAD_BYTES -
  INDEX_KEY_MAX_BYTES;

export function projectTranscriptIdentity(
  identity: TranscriptFileIdentity
): ProjectedTranscriptIdentity {
  const externalSessionId = projectIndexKey(
    identity.externalSessionId,
    INDEX_KEY_MAX_BYTES
  );
  const fileKey = projectIndexKey(
    identity.fileKey,
    TRANSCRIPT_FILE_KEY_MAX_BYTES
  );
  return {
    computeTargetId: identity.computeTargetId,
    externalSessionId: externalSessionId.value,
    fileKey: fileKey.value,
    projectedCount: countProjected(externalSessionId, fileKey),
  };
}

export function projectedIdentityColumns(identity: TranscriptFileIdentity): {
  externalSessionId: string;
  fileKey: string;
} {
  const projected = projectTranscriptIdentity(identity);
  return {
    externalSessionId: projected.externalSessionId,
    fileKey: projected.fileKey,
  };
}

export function reportTranscriptIndexKeyProjections(
  organizationId: string,
  projected: ProjectedTranscriptIdentity
): void {
  if (projected.projectedCount === 0) {
    return;
  }
  const scope = {
    computeTargetId: projected.computeTargetId,
    organizationId,
  };
  try {
    if (!transcriptIndexKeyProjectionGate.record(scope, Date.now())) {
      return;
    }
    log.warn(TRANSCRIPT_INDEX_KEY_PROJECTED_MESSAGE, {
      ...scope,
      event: TRANSCRIPT_INDEX_KEY_PROJECTED_EVENT,
      projectedCount: projected.projectedCount,
      occurrences: 1,
    });
    emitTelemetryMetric({
      metric: INDEX_KEY_PROJECTED_METRIC,
      organizationId,
      computeTargetId: projected.computeTargetId,
      count: projected.projectedCount,
    });
  } catch (error) {
    log.warn("[desktop/transcripts] Failed to report projected index keys", {
      event: TRANSCRIPT_INDEX_KEY_PROJECTED_EVENT,
      computeTargetId: projected.computeTargetId,
      error: parseError(error),
    });
  }
}

export const TRANSCRIPT_INDEX_KEY_PROJECTED_EVENT =
  "desktop_transcript_index_key_projected";

export const TRANSCRIPT_INDEX_KEY_PROJECTED_MESSAGE =
  "Projected transcript index keys";

export const transcriptIndexKeyProjectionGate =
  new IndexKeyProjectionEmissionGate({
    reason: IndexKeyProjectionReason.Transcript,
    onRollup: (scope, occurrences, flushedBy) =>
      log.warn(TRANSCRIPT_INDEX_KEY_PROJECTED_MESSAGE, {
        ...scope,
        event: TRANSCRIPT_INDEX_KEY_PROJECTED_EVENT,
        occurrences,
        aggregated: true,
        flushedBy,
      }),
  });
