import { createHash } from "node:crypto";
import { ApiKeyScope } from "@repo/api/src/types/api-key";
import { ApiKeySource } from "../../generated/client";
import type { TransactionClient } from "../../generated/internal/prismaNamespace";
import { isLocalhostUrl } from "../db-utils";
import { deterministicUuid, seedLog } from "./helpers";
import type { SeedContext } from "./index";
import {
  API_KEY_PLAINTEXT_ENTROPY_HEX_CHARS,
  API_KEY_PREFIX,
  E2E_SEED_API_KEY_ENV,
  isApiKeyPlaintext,
  mintsSeedApiKey,
  type SeedRunPlan,
} from "./profiles";

const SEED_API_KEY_SCOPES = [
  ApiKeyScope.Read,
  ApiKeyScope.Write,
  ApiKeyScope.Delete,
] as const;

const SEED_API_KEY_NAME = "E2E seed key";

type SeedApiKeySkipReason = "no-secret" | "non-localhost-target";

export type SeedApiKeyDecision =
  | { mint: true; plaintext: string }
  | { mint: false; reason: SeedApiKeySkipReason };

export function resolveSeedApiKeyDecision(
  env: NodeJS.ProcessEnv
): SeedApiKeyDecision {
  const supplied = env[E2E_SEED_API_KEY_ENV]?.trim();
  if (!supplied) {
    return { mint: false, reason: "no-secret" };
  }
  if (!isApiKeyPlaintext(supplied)) {
    throw new Error(
      `${E2E_SEED_API_KEY_ENV} must be ${API_KEY_PREFIX} followed by ${API_KEY_PLAINTEXT_ENTROPY_HEX_CHARS} lowercase hex characters — the exact shape the API's own generator emits. A prefix-only or short value (\`${API_KEY_PREFIX}\`) is routed to API-key auth and hashes fine, so it would mint a non-expiring full-access credential whose plaintext is guessable. Generate one with \`openssl rand -hex 32\`.`
    );
  }
  if (!isSeedTargetLocalhost(env.DATABASE_URL)) {
    return { mint: false, reason: "non-localhost-target" };
  }
  return { mint: true, plaintext: supplied };
}

function isSeedTargetLocalhost(databaseUrl: string | undefined): boolean {
  if (!databaseUrl) {
    return false;
  }
  try {
    return isLocalhostUrl(new URL(databaseUrl));
  } catch {
    return false;
  }
}

function hashSeedApiKey(plaintext: string): string {
  return createHash("sha256").update(plaintext, "utf8").digest("hex");
}

function seedApiKeyRowId(organizationId: string, userId: string): string {
  return deterministicUuid(`api-key:${organizationId}:${userId}`);
}

export async function seedApiKeys(
  prisma: TransactionClient,
  context: SeedContext,
  plan: SeedRunPlan,
  env: NodeJS.ProcessEnv = process.env
): Promise<void> {
  if (!mintsSeedApiKey(plan.profile)) {
    return;
  }
  const decision = resolveSeedApiKeyDecision(env);
  if (!decision.mint) {
    seedLog(seedApiKeySkipMessage(plan.profile, decision.reason));
    return;
  }

  const { organizationId, userId } = context;
  const keyHash = hashSeedApiKey(decision.plaintext);
  const id = seedApiKeyRowId(organizationId, userId);
  await prisma.apiKey.deleteMany({
    where: { OR: [{ id }, { keyHash }] },
  });
  await prisma.apiKey.create({
    data: {
      id,
      organizationId,
      userId,
      name: SEED_API_KEY_NAME,
      scopes: [...SEED_API_KEY_SCOPES],
      keyHash,
      keyPrefix: API_KEY_PREFIX,
      expiresAt: null,
      source: ApiKeySource.USER_CREATED,
      gatewayId: null,
      boundPublicKey: null,
    },
    select: { id: true },
  });
  seedLog(
    `Seeded the ${plan.profile} API key from ${E2E_SEED_API_KEY_ENV} (plaintext not logged).`
  );
}

export function seedApiKeySkipMessage(
  profile: string,
  reason: SeedApiKeySkipReason
): string {
  if (reason === "no-secret") {
    return `No ${profile} API key seeded: set ${E2E_SEED_API_KEY_ENV} to an ${API_KEY_PREFIX} secret. This seed never generates or logs one.`;
  }
  return `No ${profile} API key seeded: the target DATABASE_URL is not localhost. A full-access key is minted only against a throwaway local database.`;
}
