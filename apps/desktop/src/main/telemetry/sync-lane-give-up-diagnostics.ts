import type {
  LaneGiveUpSource,
  SyncLane,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import type { LaneReArmTrigger } from "../../shared/lane-give-up.js";

export type SyncLaneGiveUpDiagnostics = {
  lane: SyncLane;
  source?: LaneGiveUpSource;
  reason?: SyncReason;
  stalledForMs?: number;
  itemsOwed?: number;
  deadLetteredCount?: number;
};

export type SyncLaneReArmDiagnostics = {
  lane: SyncLane;
  trigger?: LaneReArmTrigger;
  gaveUpForMs?: number;
};
