import { ApiKeyAuthorizationStatus } from "@repo/database/api-key-authorization";
import type { VerifiedApiKeyContextWithMetadata } from "./api-key-context";

export const ApiKeyVerificationStatus = {
  Ok: "ok",
  Invalid: "invalid",
  UnresolvableScopes: "unresolvable_scopes",
  UserInactive: ApiKeyAuthorizationStatus.UserInactive,
  OrganizationInactive: ApiKeyAuthorizationStatus.OrganizationInactive,
} as const;
export type ApiKeyVerificationStatus =
  (typeof ApiKeyVerificationStatus)[keyof typeof ApiKeyVerificationStatus];

export type ApiKeyVerificationOutcome =
  | {
      status: typeof ApiKeyVerificationStatus.Ok;
      context: VerifiedApiKeyContextWithMetadata;
    }
  | { status: typeof ApiKeyVerificationStatus.Invalid }
  | { status: typeof ApiKeyVerificationStatus.UnresolvableScopes }
  | { status: typeof ApiKeyVerificationStatus.UserInactive }
  | { status: typeof ApiKeyVerificationStatus.OrganizationInactive };
