import { getOverrideBinaryPaths } from "../../server/operations/binary-path-overrides.js";
import {
  type RepoFullNameOutcome,
  RepoFullNameStatus,
  resolveRepoFullNameOutcomeAsync,
} from "../../server/operations/git-helpers.js";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import { createColdReadGate } from "../collectors/parsing/cold-read-gate.js";
import { yieldDbHostLoop } from "../database/db-host/yield-db-host-loop.js";

export const ATTRIBUTION_MEMO_TTL_PRESENT_MS = 300_000;

export const ATTRIBUTION_MEMO_TTL_ABSENT_MS = 30_000;

export const ATTRIBUTION_MEMO_MAX_ENTRIES = 4096;

export const ATTRIBUTION_SPAWN_CONCURRENCY = 8;

export const ATTRIBUTION_YIELD_INTERVAL = 64;

export const AttributionRepoSource = {
  Live: "live",
  Memo: "memo",
} as const;
export type AttributionRepoSource =
  (typeof AttributionRepoSource)[keyof typeof AttributionRepoSource];

export type AttributionRepoResolution = {
  repositoryFullName: string | null;
  source: AttributionRepoSource;
};

export type AttributionRepoLoader = (
  repoPath: string
) => Promise<RepoFullNameOutcome>;

let attributionSpawnGate = createColdReadGate(ATTRIBUTION_SPAWN_CONCURRENCY);

export function readAttributionSpawnGateActive(): number {
  return attributionSpawnGate.active;
}

type AttributionMemoEntry = { value: string | null; expiresAt: number };

const memo = new Map<string, AttributionMemoEntry>();

const inFlight = new Map<string, Promise<string | null>>();

let yieldCount = 0;

export function resolveAttributionRepoFullName(
  repoPath: string,
  now: number = Date.now(),
  load: AttributionRepoLoader = resolveRepoFullNameOutcomeAsync
): Promise<AttributionRepoResolution> {
  const key = attributionMemoKey(repoPath);
  const cached = memo.get(key);
  if (cached && cached.expiresAt > now) {
    memo.delete(key);
    memo.set(key, cached);
    return Promise.resolve({
      repositoryFullName: cached.value,
      source: AttributionRepoSource.Memo,
    });
  }
  return startAttributionResolution(key, repoPath, now, load).then(
    (repositoryFullName) => ({
      repositoryFullName,
      source: AttributionRepoSource.Live,
    })
  );
}

export function revalidateAttributionRepoFullName(
  repoPath: string,
  now: number = Date.now(),
  load: AttributionRepoLoader = resolveRepoFullNameOutcomeAsync
): Promise<string | null> {
  const key = attributionMemoKey(repoPath);
  return startAttributionResolution(key, repoPath, now, load);
}

export function createAttributionYieldCadence(
  interval: number = ATTRIBUTION_YIELD_INTERVAL,
  yieldTo: () => Promise<void> = yieldDbHostLoop
): () => Promise<void> {
  let sinceYield = 0;
  return async () => {
    sinceYield += 1;
    if (sinceYield < interval) {
      return;
    }
    sinceYield = 0;
    yieldCount += 1;
    await yieldTo();
  };
}

export function readAttributionYieldCount(): number {
  return yieldCount;
}

export function resetAttributionYieldCount(): void {
  yieldCount = 0;
}

export function resetAttributionPathMemo(): void {
  memo.clear();
  inFlight.clear();
  attributionSpawnGate = createColdReadGate(ATTRIBUTION_SPAWN_CONCURRENCY);
}

function attributionMemoKey(repoPath: string): string {
  return `${getOverrideBinaryPaths()?.git ?? ""}\u0000${repoPath}`;
}

function startAttributionResolution(
  key: string,
  repoPath: string,
  now: number,
  load: AttributionRepoLoader
): Promise<string | null> {
  if (isTccProtectedPath(repoPath)) {
    return Promise.resolve(null);
  }
  const pending = inFlight.get(key);
  if (pending) {
    return pending;
  }
  const started = attributionSpawnGate
    .run(() => load(repoPath))
    .then((outcome) => {
      inFlight.delete(key);
      if (outcome.status !== RepoFullNameStatus.SpawnFailed) {
        rememberAttributionResolution(key, outcome.repoFullName, now);
      }
      return outcome.repoFullName;
    })
    .catch((error: unknown) => {
      inFlight.delete(key);
      throw error;
    });
  inFlight.set(key, started);
  return started;
}

function rememberAttributionResolution(
  key: string,
  value: string | null,
  now: number
): void {
  memo.delete(key);
  if (memo.size >= ATTRIBUTION_MEMO_MAX_ENTRIES) {
    const oldest = memo.keys().next();
    if (!oldest.done) {
      memo.delete(oldest.value);
    }
  }
  const ttl =
    value === null
      ? ATTRIBUTION_MEMO_TTL_ABSENT_MS
      : ATTRIBUTION_MEMO_TTL_PRESENT_MS;
  memo.set(key, { value, expiresAt: now + ttl });
}
