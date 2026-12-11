import type { ComponentSyncSendResult } from "./agent-component-sync-dead-letter.js";
import type { AgentSessionSyncServiceOptions } from "./agent-session-sync-service-options.js";
import type {
  AgentComponentCursorRow,
  AgentSessionSyncSource,
} from "./agent-session-sync-source.js";

export type AgentComponentSyncLaneOptions = Pick<
  AgentSessionSyncServiceOptions,
  | "getSource"
  | "getSyncComputeTargetId"
  | "listComponentCursorRows"
  | "listUnreadableComponentCursorRows"
  | "loadComponentRows"
  | "onComponentSyncBatchTelemetry"
  | "sendComponents"
>;

export type AgentComponentSyncLaneHost = {
  getSourceStateGeneration: () => number;
  isStarted: () => boolean;
};

export type ComponentDeadLetterRecoveryInput = {
  sendComponents: NonNullable<AgentComponentSyncLaneOptions["sendComponents"]>;
  loadComponentRows: NonNullable<
    AgentComponentSyncLaneOptions["loadComponentRows"]
  >;
  isCurrent: () => boolean;
  sinceTs: string;
  sinceId: string;
  sourceKey: string;
};

export type ComponentSendOutcomeInput = {
  sendResult: ComponentSyncSendResult;
  boundaryKey: string;
  lastRow: AgentComponentCursorRow | undefined;
  batchIds: string[];
  tombstonedIds: ReadonlySet<string>;
  componentCount: number;
  sourceKey: string;
  source: AgentSessionSyncSource | null;
};

export type ComponentCursorPersistAttempt = {
  sourceKey: string;
  seq: number;
  watermark: string;
  lastId: string;
};

export const CursorHydration = {
  Hydrated: "hydrated",
  SourceUnavailable: "source_unavailable",
  ReadFailed: "read_failed",
} as const;
export type CursorHydration =
  (typeof CursorHydration)[keyof typeof CursorHydration];
