import type { VerifiedApiKeyContext } from "@repo/api/src/types/api-key";
import type { ApiKeySource } from "@repo/database";

export type VerifiedApiKeyContextWithMetadata = VerifiedApiKeyContext & {
  apiKeyId: string;
  source: ApiKeySource;
  gatewayId: string | null;
  boundPublicKey: string | null;
  clerkUserId: string;
  organizationClerkId: string;
};
