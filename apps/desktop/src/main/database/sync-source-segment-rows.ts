import type { SyncedActivitySegmentRow } from "@repo/api/src/types/agent-session";
import { normalizeActivitySegmentEvidenceLayers } from "@repo/api/src/types/agent-session-activity-evidence";
import {
  ACTIVITY_SEGMENT_ABSOLUTE_CEILING,
  ACTIVITY_SEGMENT_PAGE_SIZE,
  ACTIVITY_SEGMENT_SYNC_MAX_ROWS,
  type SyncedSegmentQueryRow,
} from "./sync-source-bounded-reads.js";

export function mapSyncedActivitySegment(
  segment: SyncedSegmentQueryRow
): SyncedActivitySegmentRow {
  return {
    phase: segment.phase,
    startMs: Number(segment.startMs),
    endMs: Number(segment.endMs),
    confidence: segment.confidence,
    evidenceLayers: normalizeActivitySegmentEvidenceLayers(
      segment.evidenceLayers
    ),
    version: segment.version,
    workItemRef: segment.workItemRef,
    subagentId: segment.subagentId,
  };
}

export type SyncedSessionTiling = {
  activitySegmentRows?: SyncedActivitySegmentRow[];
  activitySegmentRowsStripped?: true;
};

export function resolveSyncedSessionTiling(input: {
  sessionId: string;
  segments: SyncedSegmentQueryRow[];
  refused: boolean;
  log?: (message: string) => void;
}): SyncedSessionTiling {
  if (input.refused) {
    input.log?.(
      `sync-source: session ${input.sessionId} activity tiling is past the absolute ceiling (${ACTIVITY_SEGMENT_ABSOLUTE_CEILING} rows); the read refused it — shipping the session tiling-STRIPPED and recording the repair debt`
    );
    return { activitySegmentRowsStripped: true };
  }
  const activitySegmentRows = input.segments.map(mapSyncedActivitySegment);
  if (activitySegmentRows.length > ACTIVITY_SEGMENT_SYNC_MAX_ROWS) {
    const chunks = Math.ceil(
      activitySegmentRows.length / ACTIVITY_SEGMENT_PAGE_SIZE
    );
    input.log?.(
      `sync-source: session ${input.sessionId} activity tiling exceeds the paging threshold (${activitySegmentRows.length} rows); paged across ${chunks} sync chunks`
    );
  }
  if (activitySegmentRows.length === 0) {
    return {};
  }
  return { activitySegmentRows };
}

export function groupSegmentsBySessionId(
  segmentRows: SyncedSegmentQueryRow[]
): Map<string, SyncedSegmentQueryRow[]> {
  const bySessionId = new Map<string, SyncedSegmentQueryRow[]>();
  for (const segment of segmentRows) {
    const existing = bySessionId.get(segment.sessionId);
    if (existing) {
      existing.push(segment);
    } else {
      bySessionId.set(segment.sessionId, [segment]);
    }
  }
  return bySessionId;
}
