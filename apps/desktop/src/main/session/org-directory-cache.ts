import { createHash } from "node:crypto";
import type { AgentSessionUsageByUser } from "@repo/api/src/types/agent-session";
import type { BasicUser } from "@repo/api/src/types/user";
import { z } from "zod";
import { unwrapApiEnvelope } from "../util/api-response-utils.js";
import { fetchJsonAndParse } from "../util/fetch-json-and-parse.js";
import type { DesktopAccountAdmission } from "./desktop-account-admission.js";
import { displayUserName } from "./user-display-name.js";

export type OrgDirectorySnapshot = ReadonlyMap<string, BasicUser>;

export type OwnerTokenTotals = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
};

const ORG_DIRECTORY_TTL_MS = 5 * 60 * 1000;
const ORG_DIRECTORY_TIMEOUT_MS = 10_000;
const ORG_DIRECTORY_FAILURE_BACKOFF_MS = 30 * 1000;

export const basicUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});

const orgUserSchema = basicUserSchema.passthrough();

const orgUsersSchema = z.array(orgUserSchema);

export type OrgDirectoryFetchOptions = {
  getApiOrigin: () => string | null | undefined;
  getAccountAdmission?: () => DesktopAccountAdmission | null;
  getAccessToken?: () => Promise<string | null>;
  isAuthoritativelySignedOut?: () => boolean;
  getApiKey?: () => string | null | undefined;
  fetchImpl?: typeof fetch;
};

export type OrgDirectoryPersistence = {
  load: () => { identityKey: string; users: BasicUser[] } | null;
  save: (record: { identityKey: string; users: BasicUser[] }) => void;
  clear: () => void;
};

let cachedSnapshot: Map<string, BasicUser> = new Map();
let lastFetchedAtMs = 0;
let lastAttemptedAtMs = 0;
let inFlight: { identityKey: string; promise: Promise<void> } | null = null;
let cachedIdentityKey: string | null = null;
let persistence: OrgDirectoryPersistence | null = null;
let rehydratedForIdentity: string | null = null;

export function configureOrgDirectoryPersistence(
  store: OrgDirectoryPersistence | null
): void {
  persistence = store;
  rehydratedForIdentity = null;
}

function rehydrateFromPersistence(identity: OrgDirectoryIdentity): void {
  if (
    !persistence ||
    cachedSnapshot.size > 0 ||
    rehydratedForIdentity === identity.runtimeKey
  ) {
    return;
  }
  rehydratedForIdentity = identity.runtimeKey;
  let record: { identityKey: string; users: BasicUser[] } | null = null;
  try {
    record = persistence.load();
  } catch {
    return;
  }
  if (
    !record ||
    record.identityKey !== persistenceIdentityKeyOf(identity.durableKey) ||
    !record.users.length
  ) {
    return;
  }
  cachedSnapshot = new Map(record.users.map((user) => [user.id, user]));
  cachedIdentityKey = identity.runtimeKey;
}

function identityOf(
  options: OrgDirectoryFetchOptions
): OrgDirectoryIdentity | null {
  const apiOrigin = options.getApiOrigin();
  const account = options.getAccountAdmission?.() ?? null;
  if (options.getAccountAdmission) {
    if (!(apiOrigin && account)) {
      return null;
    }
    const durableKey = `${apiOrigin}\u0000${account.organizationId}\u0000${account.userId}`;
    return {
      durableKey,
      runtimeKey: `${durableKey}\u0000${account.generation}`,
    };
  }
  const token = options.getApiKey?.();
  if (!(apiOrigin && token)) {
    return null;
  }
  return {
    durableKey: `${apiOrigin}\u0000${token}`,
    runtimeKey: `${apiOrigin}\u0000${token}`,
  };
}

type OrgDirectoryIdentity = { durableKey: string; runtimeKey: string };

function persistenceIdentityKeyOf(identityKey: string): string {
  return createHash("sha256").update(identityKey).digest("hex");
}

function clearSnapshot(): void {
  cachedSnapshot = new Map();
  lastFetchedAtMs = 0;
  lastAttemptedAtMs = 0;
  cachedIdentityKey = null;
  rehydratedForIdentity = null;
  if (persistence) {
    try {
      persistence.clear();
    } catch {}
  }
}

export function clearOrgDirectoryCache(): void {
  clearSnapshot();
  inFlight = null;
}

export function getOrgDirectorySnapshot(): OrgDirectorySnapshot {
  return cachedSnapshot;
}

export function resetOrgDirectoryCacheForTest(): void {
  persistence = null;
  clearSnapshot();
  inFlight = null;
  rehydratedForIdentity = null;
}

export async function ensureOrgDirectory(
  options: OrgDirectoryFetchOptions,
  nowMs: number = Date.now()
): Promise<void> {
  const identity = identityOf(options);
  if (!identity) {
    if (
      !options.getAccountAdmission ||
      options.isAuthoritativelySignedOut?.() !== false
    ) {
      clearSnapshot();
    }
    return;
  }
  if (cachedIdentityKey !== null && cachedIdentityKey !== identity.runtimeKey) {
    clearSnapshot();
  }
  rehydrateFromPersistence(identity);
  const isEmpty = cachedSnapshot.size === 0;
  const isStale = nowMs - lastFetchedAtMs >= ORG_DIRECTORY_TTL_MS;
  const attemptedRecently =
    lastAttemptedAtMs !== 0 &&
    nowMs - lastAttemptedAtMs < ORG_DIRECTORY_FAILURE_BACKOFF_MS;
  if (!(isEmpty || isStale)) {
    return;
  }
  if (isEmpty && attemptedRecently) {
    return;
  }
  const reusable =
    inFlight && inFlight.identityKey === identity.runtimeKey
      ? inFlight.promise
      : null;
  const refresh = reusable ?? startRefresh(options, nowMs, identity);
  if (isEmpty && !attemptedRecently) {
    await refresh;
  }
}

function startRefresh(
  options: OrgDirectoryFetchOptions,
  nowMs: number,
  identity: OrgDirectoryIdentity
): Promise<void> {
  const run = (async () => {
    const users = await fetchOrgUsers(options, identity.runtimeKey);
    if (identityOf(options)?.runtimeKey !== identity.runtimeKey) {
      return;
    }
    lastAttemptedAtMs = nowMs;
    if (users && users.length > 0) {
      cachedSnapshot = new Map(users.map((user) => [user.id, user]));
      lastFetchedAtMs = nowMs;
      cachedIdentityKey = identity.runtimeKey;
      if (persistence) {
        try {
          persistence.save({
            identityKey: persistenceIdentityKeyOf(identity.durableKey),
            users,
          });
        } catch {}
      }
    }
  })().finally(() => {
    if (inFlight?.identityKey === identity.runtimeKey) {
      inFlight = null;
    }
  });
  inFlight = { identityKey: identity.runtimeKey, promise: run };
  return run;
}

async function fetchOrgUsers(
  options: OrgDirectoryFetchOptions,
  expectedRuntimeKey: string
): Promise<BasicUser[] | null> {
  const apiOrigin = options.getApiOrigin();
  const token = options.getAccessToken
    ? await options.getAccessToken()
    : options.getApiKey?.();
  if (
    !(apiOrigin && token) ||
    identityOf(options)?.runtimeKey !== expectedRuntimeKey
  ) {
    return null;
  }
  const result = await fetchJsonAndParse("/users", orgUsersSchema, {
    apiOrigin,
    token,
    unwrap: unwrapApiEnvelope,
    sentinel: null,
    headers: { Accept: "application/json" },
    timeoutMs: ORG_DIRECTORY_TIMEOUT_MS,
    fetchImpl: options.fetchImpl,
  });
  if (!result) {
    return null;
  }
  return result.map((user) => ({
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    avatarUrl: user.avatarUrl,
  }));
}

export function resolveOwner(
  userId: string | null | undefined,
  snapshot: OrgDirectorySnapshot
): BasicUser | null {
  if (!userId) {
    return null;
  }
  return snapshot.get(userId) ?? null;
}

export function ownerDisplayName(user: BasicUser): string {
  return displayUserName(user);
}

export function buildByUserRollup(
  entries: readonly { userId: string | null; totals: OwnerTokenTotals }[],
  snapshot: OrgDirectorySnapshot
): AgentSessionUsageByUser[] {
  const accumulator = createOwnerTotalsAccumulator();
  for (const { userId, totals } of entries) {
    accumulateOwnerTotals(accumulator, userId, totals);
  }
  return buildByUserRollupFromTotals(accumulator, snapshot);
}

export function buildByUserFromCounts(
  counts: readonly { userId: string | null; sessionCount: number }[],
  snapshot: OrgDirectorySnapshot
): AgentSessionUsageByUser[] {
  const result: AgentSessionUsageByUser[] = [];
  for (const { userId, sessionCount } of counts) {
    const user = resolveOwner(userId, snapshot);
    if (!(userId && user)) {
      continue;
    }
    result.push({
      userId,
      userName: ownerDisplayName(user),
      userEmail: user.email,
      userAvatarUrl: user.avatarUrl,
      sessionCount,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCost: 0,
    });
  }
  return result.sort(compareByUserRow);
}

export type OwnerTotalsAccumulator = Map<
  string,
  { sessionCount: number } & OwnerTokenTotals
>;

export function createOwnerTotalsAccumulator(): OwnerTotalsAccumulator {
  return new Map();
}

export function accumulateOwnerTotals(
  accumulator: OwnerTotalsAccumulator,
  userId: string | null,
  totals: OwnerTokenTotals
): void {
  if (!userId) {
    return;
  }
  const existing = accumulator.get(userId);
  if (!existing) {
    accumulator.set(userId, { sessionCount: 1, ...totals });
    return;
  }
  existing.sessionCount += 1;
  existing.inputTokens += totals.inputTokens;
  existing.outputTokens += totals.outputTokens;
  existing.cacheReadTokens += totals.cacheReadTokens;
  existing.cacheWriteTokens += totals.cacheWriteTokens;
  existing.estimatedCost += totals.estimatedCost;
}

export function buildByUserRollupFromTotals(
  accumulator: OwnerTotalsAccumulator,
  snapshot: OrgDirectorySnapshot
): AgentSessionUsageByUser[] {
  const rollup: AgentSessionUsageByUser[] = [];
  for (const [userId, totals] of accumulator) {
    const user = resolveOwner(userId, snapshot);
    if (!user) {
      continue;
    }
    rollup.push({
      userId,
      userName: ownerDisplayName(user),
      userEmail: user.email,
      userAvatarUrl: user.avatarUrl,
      sessionCount: totals.sessionCount,
      inputTokens: totals.inputTokens,
      outputTokens: totals.outputTokens,
      cacheReadTokens: totals.cacheReadTokens,
      cacheWriteTokens: totals.cacheWriteTokens,
      estimatedCost: totals.estimatedCost,
    });
  }
  return rollup.sort(compareByUserRow);
}

function compareByUserRow(
  left: AgentSessionUsageByUser,
  right: AgentSessionUsageByUser
): number {
  return (
    right.sessionCount - left.sessionCount ||
    left.userId.localeCompare(right.userId)
  );
}
