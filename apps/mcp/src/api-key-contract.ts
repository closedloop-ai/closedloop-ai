import type { ApiKeyScope } from "@repo/api/src/types/api-key.js";

export type VerifiedApiKeyContext = {
  userId: string;
  organizationId: string;
  scopes: ApiKeyScope[];
};

export const ApiKeyVerificationStatus = {
  Ok: "ok",
  Invalid: "invalid",
  UnresolvableScopes: "unresolvable_scopes",
} as const;
export type ApiKeyVerificationStatus =
  (typeof ApiKeyVerificationStatus)[keyof typeof ApiKeyVerificationStatus];

export type ApiKeyVerification =
  | {
      status: typeof ApiKeyVerificationStatus.Ok;
      context: VerifiedApiKeyContext;
    }
  | { status: typeof ApiKeyVerificationStatus.Invalid }
  | { status: typeof ApiKeyVerificationStatus.UnresolvableScopes };
