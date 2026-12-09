import { GitHubAccessDenialReason } from "@repo/api/src/types/github";
import { clerkClient } from "@repo/auth/server";
import { withDb } from "@repo/database";
import { GITHUB_REQUEST_TIMEOUT_MS } from "@repo/github/bounded-fetch";
import { log } from "@repo/observability/log";
import { z } from "zod";
import { GITHUB_REPO_SCOPE } from "@/lib/github/github-connection-credential";

export type ClerkGitHubCredential = {
  token: string;
  scopes: string[];
  externalAccountId: string;
};

export type ClerkGitHubCredentialResult =
  | { ok: true; credential: ClerkGitHubCredential }
  | { ok: false; reason: GitHubAccessDenialReason };

export type ResolveClerkGitHubCredentialInput = {
  organizationId: string;
  userId: string;
};

const CLERK_CREDENTIAL_LOG_PREFIX = "[github/clerk-credential]";
const GITHUB_OAUTH_PROVIDER = "github";
const clerkHttpStatusSchema = z.object({ status: z.number() });

const inflightClerkCredentials = new Map<
  string,
  Promise<ClerkGitHubCredentialResult>
>();

export async function resolveClerkGitHubCredential(
  input: ResolveClerkGitHubCredentialInput
): Promise<ClerkGitHubCredentialResult> {
  const key = `${input.organizationId}:${input.userId}`;
  const existing = inflightClerkCredentials.get(key);
  if (existing) {
    return await existing;
  }
  const inflight = fetchClerkGitHubCredential(input).finally(() =>
    inflightClerkCredentials.delete(key)
  );
  inflightClerkCredentials.set(key, inflight);
  return await inflight;
}

async function fetchClerkGitHubCredential(
  input: ResolveClerkGitHubCredentialInput
): Promise<ClerkGitHubCredentialResult> {
  const clerkUserId = await readClerkUserId(input);
  if (!clerkUserId) {
    return { ok: false, reason: GitHubAccessDenialReason.NotConnected };
  }
  let tokens: readonly {
    token: string;
    scopes?: string[] | undefined;
    externalAccountId: string;
  }[];
  try {
    tokens = await withClerkTimeout(readClerkOauthTokens(clerkUserId));
  } catch (error) {
    log.warn(`${CLERK_CREDENTIAL_LOG_PREFIX} Clerk token fetch failed`, {
      organizationId: input.organizationId,
      userId: input.userId,
      status: extractClerkHttpStatus(error),
    });
    return { ok: false, reason: mapClerkFetchFailure(error) };
  }
  const first = tokens[0];
  if (!first) {
    return { ok: false, reason: GitHubAccessDenialReason.NotConnected };
  }
  const scopes = first.scopes ?? [];
  if (!scopes.includes(GITHUB_REPO_SCOPE)) {
    return { ok: false, reason: GitHubAccessDenialReason.InsufficientScope };
  }
  return {
    ok: true,
    credential: {
      token: first.token,
      scopes: [...scopes],
      externalAccountId: first.externalAccountId,
    },
  };
}

async function readClerkOauthTokens(clerkUserId: string) {
  const client = await clerkClient();
  const response = await client.users.getUserOauthAccessToken(
    clerkUserId,
    GITHUB_OAUTH_PROVIDER
  );
  return response.data;
}

async function readClerkUserId(
  input: ResolveClerkGitHubCredentialInput
): Promise<string | null> {
  const user = await withDb((db) =>
    db.user.findUnique({
      where: { id: input.userId, organizationId: input.organizationId },
      select: { clerkId: true },
    })
  );
  return user?.clerkId ?? null;
}

function withClerkTimeout<T>(work: Promise<T>): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_resolve, reject) => {
      setTimeout(
        () => reject(new ClerkCredentialTimeoutError()),
        GITHUB_REQUEST_TIMEOUT_MS
      ).unref?.();
    }),
  ]);
}

function mapClerkFetchFailure(error: unknown): GitHubAccessDenialReason {
  return extractClerkHttpStatus(error) === 404
    ? GitHubAccessDenialReason.NotConnected
    : GitHubAccessDenialReason.Unavailable;
}

function extractClerkHttpStatus(error: unknown): number | undefined {
  const parsed = clerkHttpStatusSchema.safeParse(error);
  return parsed.success ? parsed.data.status : undefined;
}

class ClerkCredentialTimeoutError extends Error {
  constructor() {
    super(`Clerk token fetch exceeded ${GITHUB_REQUEST_TIMEOUT_MS}ms`);
    this.name = "ClerkCredentialTimeoutError";
  }
}
