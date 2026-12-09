export const FeatureAssignmentDelivery = {
  Pending: "pending",
  Assigned: "assigned",
  Timeout: "timeout",
  Malformed: "malformed",
  IdentityMismatch: "identity-mismatch",
  MissingBridge: "missing-bridge",
  Offline: "offline",
  EvaluationFailed: "evaluation-failed",
  Unavailable: "unavailable",
} as const;
export type FeatureAssignmentDelivery =
  (typeof FeatureAssignmentDelivery)[keyof typeof FeatureAssignmentDelivery];
