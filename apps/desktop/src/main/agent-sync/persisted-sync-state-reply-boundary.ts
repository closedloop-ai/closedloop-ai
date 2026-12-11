import { z } from "zod";
import { reportRejectedDbHostReply } from "../telemetry/db-host-reply-rejection.js";
import { DbHostRejectedReplyOp } from "../telemetry/telemetry-protocol.js";
import { componentDeadLetterRecordSchema } from "./agent-component-dead-letter-persistence.js";
import { MAX_OBSERVED_TOP_IDS } from "./agent-session-sync-backoff-policy.js";
import type { PersistedSyncState } from "./agent-session-sync-source.js";
import { LANE_RUN_COLUMN_SCHEMAS } from "./sync-cursor-state-source.js";

export const PERSISTED_SYNC_STATE_SHAPE = {
  observedTopUpdatedAt: z.iso.datetime().nullable(),
  observedIdsAtTopUpdatedAt: z.array(z.string()).max(MAX_OBSERVED_TOP_IDS),
  deadLetteredIds: z.array(z.string()),
  deadLetterAttempts: z.array(componentDeadLetterRecordSchema).optional(),
  deadLetterAttemptsDropped: z.int().nonnegative().optional(),
  laneGaveUpAt: LANE_RUN_COLUMN_SCHEMAS.laneGaveUpAt.optional(),
  laneStalledSince: LANE_RUN_COLUMN_SCHEMAS.laneStalledSince.optional(),
  laneGaveUpReason: LANE_RUN_COLUMN_SCHEMAS.laneGaveUpReason.optional(),
  laneGaveUpSource: LANE_RUN_COLUMN_SCHEMAS.laneGaveUpSource.optional(),
} satisfies Record<keyof PersistedSyncState, z.ZodTypeAny>;

const persistedSyncStateBoundarySchema = z.looseObject(
  PERSISTED_SYNC_STATE_SHAPE
);

export function readPersistedSyncState(
  value: unknown
): PersistedSyncState | null {
  if (value === null) {
    return null;
  }
  const parsed = persistedSyncStateBoundarySchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  reportRejectedDbHostReply({ op: DbHostRejectedReplyOp.LoadSyncState });
  const salvaged = persistedSyncStateBoundarySchema.safeParse(
    withoutUnreadableLaneRunFields(value)
  );
  return salvaged.success ? salvaged.data : null;
}

const FIELDS_THAT_DEGRADE_ALONE = [
  "laneStalledSince",
  "laneGaveUpReason",
  "laneGaveUpSource",
] as const satisfies readonly (keyof PersistedSyncState)[];

function withoutUnreadableLaneRunFields(value: unknown): unknown {
  const object = z.looseObject({}).safeParse(value);
  if (!object.success) {
    return value;
  }
  const kept: Record<string, unknown> = { ...object.data };
  for (const field of FIELDS_THAT_DEGRADE_ALONE) {
    if (!PERSISTED_SYNC_STATE_SHAPE[field].safeParse(kept[field]).success) {
      Reflect.deleteProperty(kept, field);
    }
  }
  return kept;
}
