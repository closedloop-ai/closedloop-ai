export const GitHubPRState = {
  Open: "OPEN",
  Merged: "MERGED",
  Closed: "CLOSED",
} as const;
export type GitHubPRState = (typeof GitHubPRState)[keyof typeof GitHubPRState];

export const StatusCheckRollupFailureReason = {
  InvalidInput: "invalid_input",
  RateLimited: "rate_limited",
  PermissionDenied: "permission_denied",
  GraphqlError: "graphql_error",
} as const;
export type StatusCheckRollupFailureReason =
  (typeof StatusCheckRollupFailureReason)[keyof typeof StatusCheckRollupFailureReason];

export type StatusCheckRollupState =
  | "SUCCESS"
  | "FAILURE"
  | "ERROR"
  | "PENDING"
  | "EXPECTED";

export const GitHubConnectReturnStatus = {
  Connected: "connected",
  Error: "error",
} as const;
export type GitHubConnectReturnStatus =
  (typeof GitHubConnectReturnStatus)[keyof typeof GitHubConnectReturnStatus];

export const GITHUB_ERROR_CODES = {
  NOT_AUTHENTICATED: "not_authenticated",
  NOT_CONFIGURED: "not_configured",
  MISSING_PARAMS: "missing_params",
  INVALID_STATE: "invalid_state",
  CONNECTION_FAILED: "connection_failed",
  OAUTH_FAILED: "oauth_failed",
} as const;
export type GitHubErrorCode =
  (typeof GITHUB_ERROR_CODES)[keyof typeof GITHUB_ERROR_CODES];
