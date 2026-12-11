export const DeploymentState = {
  Queued: "queued",
  Pending: "pending",
  Waiting: "waiting",
  InProgress: "in_progress",
  Success: "success",
  Failure: "failure",
  Error: "error",
  Inactive: "inactive",
} as const;
export type DeploymentState =
  (typeof DeploymentState)[keyof typeof DeploymentState];

export const DEPLOYMENT_STATE_OPTIONS = Object.values(DeploymentState);
