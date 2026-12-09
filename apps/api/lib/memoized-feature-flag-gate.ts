import { BoundedMap } from "@repo/lib/bounded-map";
import type {
  SharedFlagDecision,
  SharedFlagDecisionStore,
} from "@/lib/feature-flag-decision-store";
import {
  evaluateFeatureFlagForAnyIdentity,
  type FeatureFlagIdentity,
  resolveDistinctIdsForIdentity,
} from "@/lib/feature-flag-identity";
import { recordCheckedServerFeatureFlag } from "@/lib/feature-flags/feature-flag-request-scope";
import { resolveUnmemoizedFeatureFlagValue } from "@/lib/feature-flags/server-feature-flag-evaluation";
import type { RegisteredServerFeatureFlag } from "@/lib/feature-flags/server-feature-flags";

export type MemoizedFeatureFlagGateOptions = {
  flag: RegisteredServerFeatureFlag;
  unavailableLogKey: string;
  ttlMs: number;
  unavailableBackoffMs: number;
  maxEntries: number;
  allowExpiredLocalDecision?: boolean;
  sharedDecisionStore?: SharedFlagDecisionStore;
  sharedDecisionTtlMs?: number;
};

export type MemoizedFeatureFlagGate = {
  resolve(identity: FeatureFlagIdentity, now?: number): Promise<boolean>;
  clear(): void;
};

type GateDecision = {
  value: boolean;
  decidedAt: number | null;
  expiresAt: number;
  inherited: boolean;
};

type FallbackCandidate = SharedFlagDecision & {
  origin: "local" | "shared";
};

export function createMemoizedFeatureFlagGate(
  options: MemoizedFeatureFlagGateOptions
): MemoizedFeatureFlagGate {
  const memo = createGateMemo(options, (identity) =>
    evaluateFeatureFlagForAnyIdentity(
      options.flag,
      identity,
      options.unavailableLogKey
    )
  );
  return {
    clear: memo.clear,
    async resolve(
      identity: FeatureFlagIdentity,
      now: number = Date.now()
    ): Promise<boolean> {
      recordCheckedServerFeatureFlag(options.flag.key);
      const unmemoized = await resolveUnmemoizedFeatureFlagValue(
        options.flag,
        resolveDistinctIdsForIdentity(identity)
      );
      if (unmemoized !== undefined) {
        return unmemoized;
      }
      return (await memo.resolveMemoized(identity, now)) ?? false;
    },
  };
}

export type MemoizedOrganizationFeatureFlagGate = {
  resolve(organizationId: string, now?: number): Promise<boolean | null>;
  clear(): void;
};

export function createMemoizedOrganizationFeatureFlagGate(
  options: Omit<
    MemoizedFeatureFlagGateOptions,
    "sharedDecisionStore" | "sharedDecisionTtlMs"
  > & {
    evaluate: (organizationId: string) => Promise<boolean | null>;
  }
): MemoizedOrganizationFeatureFlagGate {
  const memo = createGateMemo(options, (identity) =>
    options.evaluate(identity.userId)
  );
  return {
    clear: memo.clear,
    resolve: (organizationId, now = Date.now()) =>
      memo.resolveMemoized({ userId: organizationId }, now),
  };
}

function createGateMemo(
  options: MemoizedFeatureFlagGateOptions,
  evaluate: (identity: FeatureFlagIdentity) => Promise<boolean | null>
): {
  clear(): void;
  resolveMemoized(
    identity: FeatureFlagIdentity,
    now: number
  ): Promise<boolean | null>;
} {
  const decisions = new BoundedMap<string, GateDecision>(options.maxEntries);

  const inFlight = new Map<string, Promise<boolean | null>>();

  async function evaluateAndStore(
    cacheKey: string,
    identity: FeatureFlagIdentity,
    now: number
  ): Promise<boolean | null> {
    const evaluated = await evaluate(identity);

    if (evaluated !== null) {
      decisions.set(cacheKey, {
        value: evaluated,
        decidedAt: now,
        expiresAt: now + options.ttlMs,
        inherited: false,
      });
      await options.sharedDecisionStore?.publish(options.flag.key, cacheKey, {
        value: evaluated,
        decidedAt: now,
      });
      return evaluated;
    }

    const local =
      options.allowExpiredLocalDecision === false
        ? undefined
        : decisions.get(cacheKey);
    const candidates: FallbackCandidate[] = [];
    if (
      local &&
      local.decidedAt !== null &&
      !isExpiredInheritance(local, now)
    ) {
      candidates.push({
        value: local.value,
        decidedAt: local.decidedAt,
        origin: local.inherited ? "shared" : "local",
      });
    }
    const shared = await readSharedDecision(cacheKey, now);
    if (shared) {
      candidates.push({ ...shared, origin: "shared" });
    }
    const fallback = freshest(candidates);

    decisions.set(cacheKey, {
      value: fallback?.value ?? false,
      decidedAt: fallback?.decidedAt ?? null,
      expiresAt: reArmExpiresAt(fallback, now),
      inherited: fallback?.origin === "shared",
    });
    return fallback?.value ?? null;
  }

  function reArmExpiresAt(
    fallback: FallbackCandidate | null,
    now: number
  ): number {
    const backoffExpiry = now + options.unavailableBackoffMs;
    const windowMs = options.sharedDecisionTtlMs;
    if (fallback?.origin !== "shared" || windowMs === undefined) {
      return backoffExpiry;
    }
    return Math.min(backoffExpiry, fallback.decidedAt + windowMs);
  }

  function isExpiredInheritance(entry: GateDecision, now: number): boolean {
    const windowMs = options.sharedDecisionTtlMs;
    return (
      entry.inherited &&
      entry.decidedAt !== null &&
      windowMs !== undefined &&
      now - entry.decidedAt > windowMs
    );
  }

  async function readSharedDecision(
    cacheKey: string,
    now: number
  ): Promise<SharedFlagDecision | null> {
    const store = options.sharedDecisionStore;
    const windowMs = options.sharedDecisionTtlMs;
    if (!(store && windowMs)) {
      return null;
    }
    const stored = await store.read(options.flag.key, cacheKey);
    if (!stored || now - stored.decidedAt > windowMs) {
      return null;
    }
    return stored;
  }

  return {
    clear() {
      decisions.clear();
    },
    resolveMemoized,
  };

  function resolveMemoized(
    identity: FeatureFlagIdentity,
    now: number
  ): Promise<boolean | null> {
    const cacheKey = buildGateCacheKey(identity);
    const cached = decisions.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return Promise.resolve(cached.decidedAt === null ? null : cached.value);
    }

    const pending = inFlight.get(cacheKey);
    if (pending) {
      return pending;
    }

    const resolution = evaluateAndStore(cacheKey, identity, now).finally(() => {
      inFlight.delete(cacheKey);
    });
    inFlight.set(cacheKey, resolution);
    return resolution;
  }
}

function buildGateCacheKey(identity: FeatureFlagIdentity): string {
  return JSON.stringify(resolveDistinctIdsForIdentity(identity));
}

function freshest(
  candidates: readonly FallbackCandidate[]
): FallbackCandidate | null {
  let winner: FallbackCandidate | null = null;
  for (const candidate of candidates) {
    if (winner === null || outranks(candidate, winner)) {
      winner = candidate;
    }
  }
  return winner;
}

function outranks(
  candidate: FallbackCandidate,
  winner: FallbackCandidate
): boolean {
  if (candidate.decidedAt !== winner.decidedAt) {
    return candidate.decidedAt > winner.decidedAt;
  }
  return candidate.origin === "shared" && winner.origin === "local";
}
