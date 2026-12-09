import {
  GitHubAccessDenialReason,
  GitHubCredentialKind,
} from "@repo/api/src/types/github";
import {
  type Result as DomainResult,
  Result,
} from "@repo/api/src/types/result";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github";
import { getUserTokenOctokit } from "@repo/github/user-token-auth";
import { log } from "@repo/observability/log";
import { z } from "zod";
import {
  extractGitHubHttpStatus,
  type GitHubAccessError,
  GitHubAccessIntent,
  GitHubCapabilityTtlMs,
  type GitHubClient,
  mapGitHubReadFailureToDenial,
  mapInstallationAcquisitionFailure,
} from "@/lib/github/github-access";
import { saveCapabilityVerdict } from "@/lib/github/github-capability-store";
import {
  type GitHubCapabilityRecord,
  normalizeGitHubName,
  storedGitHubCredentialKind,
} from "@/lib/github/github-connection-credential";
import {
  type GitHubUserCredential,
  resolveGitHubUserCredential,
} from "@/lib/github/github-user-credential";
import { acquireInstallationClient } from "@/lib/github/installation-client";

export type GetGitHubClientInput = {
  organizationId: string;
  userId: string;
  target: { owner: string; repo?: string };
  intent: GitHubAccessIntent;
};

export type GetGitHubClientOptions = {
  now?: Date;
  fetch?: typeof fetch;
};

export async function getGitHubClient(
  input: GetGitHubClientInput,
  options: GetGitHubClientOptions = {}
): Promise<DomainResult<GitHubClient, GitHubAccessError>> {
  if (input.intent === GitHubAccessIntent.Manage) {
    return await resolveInstallationClient(input);
  }
  return await resolveUserClient(input, options);
}

const RESOLVER_LOG_PREFIX = "[github/client-resolver]";

const denialReasonSchema = z.enum(GitHubAccessDenialReason);

const CapabilityCacheOutcome = {
  Miss: "cache_miss",
  Positive: "cache_positive",
} as const;
type CapabilityCacheOutcome =
  (typeof CapabilityCacheOutcome)[keyof typeof CapabilityCacheOutcome];

const inflightTargetProbes = new Map<
  string,
  Promise<DomainResult<GitHubClient, GitHubAccessError>>
>();

async function resolveUserClient(
  input: GetGitHubClientInput,
  options: GetGitHubClientOptions
): Promise<DomainResult<GitHubClient, GitHubAccessError>> {
  const now = options.now ?? new Date();
  const normalizedOwner = normalizeGitHubName(input.target.owner);
  const normalizedRepo = input.target.repo
    ? normalizeGitHubName(input.target.repo)
    : null;
  const read = await resolveGitHubUserCredential({
    organizationId: input.organizationId,
    userId: input.userId,
    now,
    capabilityScope: {
      normalizedTargetOwner: normalizedOwner,
      normalizedTargetRepo: normalizedRepo,
    },
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  if (!read.ok) {
    return Result.err({ reason: read.denial });
  }
  return await buildUserClient(read.credential, {
    input,
    options,
    now,
    normalizedOwner,
    normalizedRepo,
  });
}

type UserClientContext = {
  input: GetGitHubClientInput;
  options: GetGitHubClientOptions;
  now: Date;
  normalizedOwner: string;
  normalizedRepo: string | null;
};

async function buildUserClient(
  credential: GitHubUserCredential,
  context: UserClientContext
): Promise<DomainResult<GitHubClient, GitHubAccessError>> {
  const kind = storedGitHubCredentialKind(credential.scopes);
  const client: GitHubClient = {
    octokit: getUserTokenOctokit(credential.token, {
      fetch: context.options.fetch,
    }),
    kind,
    actingAs: {
      githubUserId: credential.githubUserId,
      login: credential.login,
    },
    rateLimitTier: credential.rateLimitTier,
  };
  const cached = readCachedVerdict(credential.capabilities, kind, context.now);
  if (cached === CapabilityCacheOutcome.Positive) {
    return Result.ok(client);
  }
  if (cached !== CapabilityCacheOutcome.Miss) {
    return Result.err({ reason: cached });
  }
  const probeContext: TargetProbeContext = {
    client,
    credential,
    input: context.input,
    normalizedOwner: context.normalizedOwner,
    normalizedRepo: context.normalizedRepo,
    now: context.now,
  };
  const probeIdentity =
    credential.connectionId ??
    `${credential.organizationId}:${credential.userId}`;
  return await singleFlightProbe(
    `${probeIdentity}:${context.normalizedOwner}:${context.normalizedRepo ?? ""}`,
    () => probeAndCacheTargetCapability(probeContext)
  );
}

async function resolveInstallationClient(
  input: GetGitHubClientInput
): Promise<DomainResult<GitHubClient, GitHubAccessError>> {
  const normalizedOwner = normalizeGitHubName(input.target.owner);
  const installation = await withDb((db) =>
    db.gitHubInstallation.findUnique({
      where: { organizationId: input.organizationId },
      select: { installationId: true, accountLogin: true, status: true },
    })
  );
  const usable =
    installation &&
    installation.status === GitHubInstallationStatus.ACTIVE &&
    normalizeGitHubName(installation.accountLogin) === normalizedOwner;
  if (!usable) {
    return Result.err({ reason: GitHubAccessDenialReason.NoInstallation });
  }
  const acquired = await acquireInstallationClient(installation.installationId);
  if (acquired.status !== GitHubProviderResultStatus.Success) {
    return Result.err(mapInstallationAcquisitionFailure(acquired));
  }
  return Result.ok({
    octokit: acquired.value,
    kind: GitHubCredentialKind.Installation,
    actingAs: { installationId: installation.installationId },
    rateLimitTier: null,
  });
}

type TargetProbeContext = {
  client: GitHubClient;
  credential: GitHubUserCredential;
  input: GetGitHubClientInput;
  normalizedOwner: string;
  normalizedRepo: string | null;
  now: Date;
};

async function probeAndCacheTargetCapability(
  context: TargetProbeContext
): Promise<DomainResult<GitHubClient, GitHubAccessError>> {
  try {
    await runTargetProbe(context.client, context.input.target);
  } catch (error) {
    return await mapTargetProbeFailure(context, error);
  }
  await persistTargetVerdictBestEffort(
    context,
    null,
    GitHubCapabilityTtlMs.Positive
  );
  return Result.ok(context.client);
}

async function persistTargetVerdictBestEffort(
  context: TargetProbeContext,
  denialReason: GitHubAccessDenialReason | null,
  ttlMs: number
): Promise<void> {
  const connectionId = context.credential.connectionId;
  if (connectionId === null) {
    return;
  }
  try {
    await persistTargetVerdictThrowing(
      context,
      denialReason,
      ttlMs,
      connectionId
    );
  } catch {
    log.warn(`${RESOLVER_LOG_PREFIX} failed to persist capability verdict`, {
      organizationId: context.input.organizationId,
      userId: context.input.userId,
      targetOwner: context.input.target.owner,
      targetRepo: context.input.target.repo ?? null,
    });
  }
}

async function runTargetProbe(
  client: GitHubClient,
  target: GetGitHubClientInput["target"]
): Promise<void> {
  if (target.repo) {
    await client.octokit.rest.repos.get({
      owner: target.owner,
      repo: target.repo,
    });
    return;
  }
  await client.octokit.rest.users.getByUsername({ username: target.owner });
}

async function mapTargetProbeFailure(
  context: TargetProbeContext,
  error: unknown
): Promise<DomainResult<GitHubClient, GitHubAccessError>> {
  const denial = mapGitHubReadFailureToDenial(error, context.now.getTime());
  if (denial.reason === GitHubAccessDenialReason.NoInstallation) {
    await persistTargetVerdictBestEffort(
      context,
      GitHubAccessDenialReason.NoInstallation,
      GitHubCapabilityTtlMs.Negative
    );
  }
  if (denial.reason === GitHubAccessDenialReason.Unavailable) {
    log.warn(`${RESOLVER_LOG_PREFIX} target probe failed`, {
      organizationId: context.input.organizationId,
      userId: context.input.userId,
      targetOwner: context.input.target.owner,
      status: extractGitHubHttpStatus(error),
    });
  }
  return Result.err(denial);
}

async function persistTargetVerdictThrowing(
  context: TargetProbeContext,
  denialReason: GitHubAccessDenialReason | null,
  ttlMs: number,
  githubUserConnectionId: string
): Promise<void> {
  await withDb((db) =>
    saveCapabilityVerdict(db, {
      organizationId: context.input.organizationId,
      githubUserConnectionId,
      targetOwner: context.input.target.owner,
      normalizedTargetOwner: context.normalizedOwner,
      targetRepo: context.normalizedRepo,
      credentialKind: context.client.kind,
      denialReason,
      installationId: null,
      checkedAt: context.now,
      expiresAt: new Date(context.now.getTime() + ttlMs),
    })
  );
}

async function singleFlightProbe(
  key: string,
  run: () => Promise<DomainResult<GitHubClient, GitHubAccessError>>
): Promise<DomainResult<GitHubClient, GitHubAccessError>> {
  const existing = inflightTargetProbes.get(key);
  if (existing) {
    return await existing;
  }
  const probe = run().finally(() => inflightTargetProbes.delete(key));
  inflightTargetProbes.set(key, probe);
  return await probe;
}

function readCachedVerdict(
  capabilities: readonly GitHubCapabilityRecord[],
  resolvedKind: GitHubCredentialKind,
  now: Date
): CapabilityCacheOutcome | GitHubAccessDenialReason {
  const row = capabilities[0];
  if (!row) {
    return CapabilityCacheOutcome.Miss;
  }
  if (
    row.denialReason !== null &&
    now.getTime() - row.checkedAt.getTime() >= GitHubCapabilityTtlMs.Negative
  ) {
    return CapabilityCacheOutcome.Miss;
  }
  if (row.credentialKind !== resolvedKind) {
    return CapabilityCacheOutcome.Miss;
  }
  if (row.denialReason === null) {
    return CapabilityCacheOutcome.Positive;
  }
  const parsed = denialReasonSchema.safeParse(row.denialReason);
  return parsed.success ? parsed.data : CapabilityCacheOutcome.Miss;
}
