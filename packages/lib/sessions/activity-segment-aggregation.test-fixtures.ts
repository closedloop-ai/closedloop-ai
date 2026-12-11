import type { SyncedActivitySegmentRow } from "@repo/api/src/types/agent-session";

export function activitySegmentRow(
  overrides: Partial<SyncedActivitySegmentRow> & {
    phase: string;
    startMs: number;
    endMs: number;
  }
): SyncedActivitySegmentRow {
  return {
    confidence: 0.9,
    evidenceLayers: ["structural"],
    version: 1,
    workItemRef: null,
    subagentId: null,
    ...overrides,
  };
}
