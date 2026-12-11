export const VibeEnvironmentFailureReason = {
  HostNotAllowed: "host_not_allowed",
  WrongDeployment: "wrong_deployment",
  NotAPreviewSchema: "not_a_preview_schema",
  WrongState: "wrong_state",
  Refused: "refused",
  Failed: "failed",
} as const;

export type VibeEnvironmentFailureReason =
  (typeof VibeEnvironmentFailureReason)[keyof typeof VibeEnvironmentFailureReason];

export const VIBE_ENVIRONMENT_ROWS_MAX_BYTES = 4 * 1024 * 1024;

export const VIBE_ENVIRONMENT_OBJECT_KEY_MAX_LENGTH = 900;

export const VIBE_ENVIRONMENT_CLERK_ORG_AMBIGUOUS = "clerk_org_ambiguous";

export const VIBE_ENVIRONMENT_CLERK_ORG_NO_ADMIN = "clerk_org_no_admin";

export const VIBE_ENVIRONMENT_CLERK_ORG_NOT_ADMIN = "clerk_org_not_admin";

export const VibeEnvironmentOrgChoice = {
  Requested: "requested",
  OnlyOrg: "only_org",
  OnlyAdminOrg: "only_admin_org",
  LastActive: "last_active",
  AlreadyBound: "already_bound",
} as const;

export type VibeEnvironmentOrgChoice =
  (typeof VibeEnvironmentOrgChoice)[keyof typeof VibeEnvironmentOrgChoice];
