export const DEAD_END_TELEMETRY_CHANNEL = "desktop:dead-end-telemetry";

export const DeadEndFlowTreatment = {
  SessionsListStalled: "sessions_list_stalled",
  SessionsListUnavailable: "sessions_list_unavailable",
  SessionsListEmpty: "sessions_list_empty",
  SessionDetailStalled: "session_detail_stalled",
  SessionDetailNotFound: "session_detail_not_found",
  SessionDetailUnavailable: "session_detail_unavailable",
  BranchesListUnavailable: "branches_list_unavailable",
  BranchesListEmpty: "branches_list_empty",
  Unknown: "unknown",
} as const;

export type DeadEndFlowTreatment =
  (typeof DeadEndFlowTreatment)[keyof typeof DeadEndFlowTreatment];

export const DeadEndFlowPhase = {
  Rendered: "rendered",
  RetryAttempted: "retry_attempted",
  RetrySettled: "retry_settled",
} as const;

export type DeadEndFlowPhase =
  (typeof DeadEndFlowPhase)[keyof typeof DeadEndFlowPhase];

export const DeadEndFlowState = {
  Loading: "loading",
  Unavailable: "unavailable",
  NotApplicable: "not_applicable",
  Unknown: "unknown",
  TrueZero: "true_zero",
} as const;

export type DeadEndFlowState =
  (typeof DeadEndFlowState)[keyof typeof DeadEndFlowState];

export const DeadEndFlowReason = {
  NotYetSynced: "not_yet_synced",
  Absent: "absent",
  FetchFailed: "fetch_failed",
  PermissionDenied: "permission_denied",
  LoadingThresholdExceeded: "loading_threshold_exceeded",
  FilteredOut: "filtered_out",
  Unclassified: "unclassified",
} as const;

export type DeadEndFlowReason =
  (typeof DeadEndFlowReason)[keyof typeof DeadEndFlowReason];

export const DeadEndFlowRetryOutcome = {
  Recovered: "recovered",
  StillDeadEnd: "still_dead_end",
} as const;

export type DeadEndFlowRetryOutcome =
  (typeof DeadEndFlowRetryOutcome)[keyof typeof DeadEndFlowRetryOutcome];

export type DeadEndTelemetryCause = {
  treatment: DeadEndFlowTreatment;
  state: DeadEndFlowState;
  reason: DeadEndFlowReason;
  retryOffered: boolean;
  httpStatus?: number;
};

export type DeadEndTelemetryPayload =
  | DeadEndRenderedTelemetryPayload
  | DeadEndSettledTelemetryPayload;

export type DeadEndRenderedTelemetryPayload = DeadEndTelemetryCause & {
  phase:
    | typeof DeadEndFlowPhase.Rendered
    | typeof DeadEndFlowPhase.RetryAttempted;
  retryAttempt: number;
  retryOutcome?: never;
  readsCloud?: boolean;
};

export type DeadEndSettledTelemetryPayload = DeadEndTelemetryCause & {
  phase: typeof DeadEndFlowPhase.RetrySettled;
  retryAttempt: number;
  retryOutcome: DeadEndFlowRetryOutcome;
};
