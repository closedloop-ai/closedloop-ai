import type { ActivityTilingSkipReason } from "./activity-segment-persistence";
import type {
  MonitoredActivityCollisionReport,
  MonitoredActivityOutcomeCounts,
} from "./monitored-session-activity-persistence";
import type { SessionHoldReason } from "./wire-data-revision";

export type UpsertSessionSliceResult = {
  persisted: boolean;
  retryRequired?: boolean;
  monitoredActivityOutcomeCounts?: MonitoredActivityOutcomeCounts;
  monitoredActivityCollisionReports?: MonitoredActivityCollisionReport[];
  unmodelledStatus: string | null;
  droppedContradictorySessionEnd: boolean;
  droppedImplausibleCreatedAt?: boolean;
  droppedImplausibleDefinitionWriteTimes?: number;
  droppedMalformedDefinitionWriteHashes?: number;
  droppedOverCapDefinitionWriteHashes?: number;
  observedRepositoryFullNames: string[];
  indexKeyProjections: number;
  droppedOverflowUsageBuckets?: readonly string[];
  unstorableCounterFields?: readonly string[];
  activityTilingSkipReason?: ActivityTilingSkipReason | null;
  heldRevisionReason?: SessionHoldReason | null;
  evidenceLinksSessionId?: string;
  evidenceBindingSessionIds?: readonly string[];
  implementationEvidenceSessionId?: string;
  allocationProjectionSessionId?: string;
};
