import {
  LaneGiveUpSource,
  SyncLane,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import {
  LaneGiveUpStampDefect,
  readLaneGiveUpStamp,
} from "../../shared/lane-give-up.js";
import type { PersistedSyncState } from "../agent-sync/agent-session-sync-source.js";
import { LANE_RUN_COLUMN_SCHEMAS } from "../agent-sync/sync-cursor-state-source.js";

export type LaneRunProducerPolicy = {
  produces: boolean;
  resumesHold: boolean;
};

export const LANE_RUN_POLICY: Record<
  SyncLane,
  Record<LaneGiveUpSource, LaneRunProducerPolicy>
> = {
  [SyncLane.SessionMetadata]: {
    [LaneGiveUpSource.EnvironmentalGate]: { produces: true, resumesHold: true },
    [LaneGiveUpSource.RowCeiling]: { produces: true, resumesHold: false },
  },
  [SyncLane.ComponentInventory]: {
    [LaneGiveUpSource.EnvironmentalGate]: { produces: true, resumesHold: true },
    [LaneGiveUpSource.RowCeiling]: { produces: false, resumesHold: false },
  },
  [SyncLane.InvocationParts]: {
    [LaneGiveUpSource.EnvironmentalGate]: {
      produces: false,
      resumesHold: false,
    },
    [LaneGiveUpSource.RowCeiling]: { produces: false, resumesHold: false },
  },
  [SyncLane.TranscriptArchive]: {
    [LaneGiveUpSource.EnvironmentalGate]: {
      produces: false,
      resumesHold: false,
    },
    [LaneGiveUpSource.RowCeiling]: { produces: false, resumesHold: false },
  },
  [SyncLane.TraceComments]: {
    [LaneGiveUpSource.EnvironmentalGate]: {
      produces: false,
      resumesHold: false,
    },
    [LaneGiveUpSource.RowCeiling]: { produces: false, resumesHold: false },
  },
};

export const LANE_RUN_LEGACY_SOURCE: Record<SyncLane, LaneGiveUpSource | null> =
  {
    [SyncLane.SessionMetadata]: LaneGiveUpSource.RowCeiling,
    [SyncLane.ComponentInventory]: LaneGiveUpSource.EnvironmentalGate,
    [SyncLane.InvocationParts]: null,
    [SyncLane.TranscriptArchive]: null,
    [SyncLane.TraceComments]: null,
  };

export type PersistedLaneRunRead = Pick<
  PersistedSyncState,
  "laneStalledSince" | "laneGaveUpAt" | "laneGaveUpReason" | "laneGaveUpSource"
>;

export type LaneRunInstantRead = {
  atMs: number | null;
  storedMs: number | null;
  defect: LaneGiveUpStampDefect | null;
};

export type LaneRunRecordRead = {
  origin: LaneRunInstantRead;
  giveUp: LaneRunInstantRead;
  reason: SyncReason | null;
  source: LaneGiveUpSource | null;
};

export function readLaneRunRecord(
  persisted: PersistedLaneRunRead,
  lane: SyncLane,
  nowMs: number
): LaneRunRecordRead {
  const origin = readLaneRunInstant(persisted.laneStalledSince, nowMs);
  const giveUp = readLaneRunInstant(persisted.laneGaveUpAt, nowMs);
  if (giveUp.atMs === null) {
    return { origin, giveUp, reason: null, source: null };
  }
  return {
    origin,
    giveUp,
    reason: readLaneGiveUpReason(persisted.laneGaveUpReason),
    source: readLaneGiveUpSource(persisted.laneGaveUpSource, lane),
  };
}

export function laneRunResumesHold(
  lane: SyncLane,
  source: LaneGiveUpSource | null
): boolean {
  return source === null ? false : LANE_RUN_POLICY[lane][source].resumesHold;
}

export function laneGateGiveUpSource(lane: SyncLane): LaneGiveUpSource | null {
  return laneGiveUpSourceFor(lane, LaneGiveUpSource.EnvironmentalGate);
}

export function laneGiveUpSourceFor(
  lane: SyncLane,
  source: LaneGiveUpSource
): LaneGiveUpSource | null {
  return LANE_RUN_POLICY[lane][source].produces ? source : null;
}

function readLaneRunInstant(
  value: string | undefined,
  nowMs: number
): LaneRunInstantRead {
  if (
    value !== undefined &&
    !LANE_RUN_INSTANT_SCHEMA.safeParse(value).success
  ) {
    return {
      atMs: null,
      storedMs: null,
      defect: LaneGiveUpStampDefect.Unreadable,
    };
  }
  const read = readLaneGiveUpStamp(value, nowMs);
  return {
    atMs: read.gaveUpAtMs,
    storedMs: read.storedMs,
    defect: read.defect,
  };
}

function readLaneGiveUpReason(value: string | undefined): SyncReason | null {
  if (value === undefined || !Object.hasOwn(RESUMABLE_GIVE_UP_REASON, value)) {
    return null;
  }
  const reason = value as SyncReason;
  return RESUMABLE_GIVE_UP_REASON[reason] ? reason : null;
}

function readLaneGiveUpSource(
  value: string | undefined,
  lane: SyncLane
): LaneGiveUpSource | null {
  if (value === undefined) {
    return LANE_RUN_LEGACY_SOURCE[lane];
  }
  return Object.hasOwn(LANE_GIVE_UP_SOURCE_IS_MEMBER, value)
    ? (value as LaneGiveUpSource)
    : null;
}

const RESUMABLE_GIVE_UP_REASON: Record<SyncReason, boolean> = {
  [SyncReason.AckClearFailed]: true,
  [SyncReason.AckOmitted]: true,
  [SyncReason.AckTimeout]: true,
  [SyncReason.FeatureDisabled]: true,
  [SyncReason.GenerationConflict]: true,
  [SyncReason.IngestionFailed]: true,
  [SyncReason.LocallyOversized]: true,
  [SyncReason.PartConflict]: true,
  [SyncReason.ProtocolUnsupported]: true,
  [SyncReason.RateLimited]: true,
  [SyncReason.SessionMissing]: true,
  [SyncReason.SourceMissing]: true,
  [SyncReason.TargetNotOwned]: true,
  [SyncReason.TransportError]: true,
  [SyncReason.TransportTimeout]: true,
  [SyncReason.TransportUnavailable]: true,
  [SyncReason.Unauthenticated]: true,
  [SyncReason.Unhydratable]: true,
  [SyncReason.UploadConflict]: true,
  [SyncReason.ValidationFailed]: true,
  [SyncReason.LaneGaveUp]: false,
  [SyncReason.LocalReadFailed]: true,
};

const LANE_GIVE_UP_SOURCE_IS_MEMBER: Record<LaneGiveUpSource, true> = {
  [LaneGiveUpSource.EnvironmentalGate]: true,
  [LaneGiveUpSource.RowCeiling]: true,
};

const LANE_RUN_INSTANT_SCHEMA = LANE_RUN_COLUMN_SCHEMAS.laneGaveUpAt;

export const LaneRunDefectName = {
  GiveUpStampUnreadable: "give-up-stamp-unreadable",
  GiveUpStampFuture: "give-up-stamp-future",
  RunOriginUnreadable: "run-origin-unreadable",
  RunOriginFuture: "run-origin-future",
} as const;

export type LaneRunDefectName =
  (typeof LaneRunDefectName)[keyof typeof LaneRunDefectName];

export type LaneRunDefectNote = {
  name: LaneRunDefectName;
  message: string;
};

export function laneRunDefectNotes(
  read: LaneRunRecordRead,
  persisted: PersistedLaneRunRead | null | undefined
): readonly LaneRunDefectNote[] {
  const notes: LaneRunDefectNote[] = [];
  if (read.giveUp.defect === LaneGiveUpStampDefect.Unreadable) {
    notes.push({
      name: LaneRunDefectName.GiveUpStampUnreadable,
      message: `durable lane give-up stamp was unreadable (${persisted?.laneGaveUpAt}); the lane resumes attempting and re-stamps if the outage is still on`,
    });
  }
  if (read.giveUp.defect === LaneGiveUpStampDefect.Future) {
    notes.push({
      name: LaneRunDefectName.GiveUpStampFuture,
      message: `durable lane give-up stamp was ahead of the clock (${persisted?.laneGaveUpAt}); normalized to now and rewritten so the re-arm window measures from a real instant`,
    });
  }
  if (read.origin.defect === LaneGiveUpStampDefect.Unreadable) {
    notes.push({
      name: LaneRunDefectName.RunOriginUnreadable,
      message: `durable lane run origin was unreadable (${persisted?.laneStalledSince}); the lane opens a fresh run rather than giving up on a duration it cannot substantiate`,
    });
  }
  if (read.origin.defect === LaneGiveUpStampDefect.Future) {
    notes.push({
      name: LaneRunDefectName.RunOriginFuture,
      message: `durable lane run origin was ahead of the clock (${persisted?.laneStalledSince}); normalized to now and rewritten so the ceiling measures from a real instant`,
    });
  }
  return notes;
}
