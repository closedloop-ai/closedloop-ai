import { parseArgs } from "node:util";

export type SchemaCategory = "active" | "stale" | "orphaned";

export type CategoryCounters = {
  "ttl-expired": { kept: number; dropped: number; errored: number };
  orphan: { kept: number; dropped: number; errored: number };
  "orphan-branch": { kept: number; dropped: number; errored: number };
  "pr-closed": { kept: number; dropped: number; errored: number };
  registryReadErrored: number;
  deferredDrops: number;
};

export type CounterBucket = Exclude<
  keyof CategoryCounters,
  "registryReadErrored" | "deferredDrops"
>;

export type CategorizeSchemaInput = {
  schemaName: string;
  registryRow: { lastSeenAt: Date } | null;
  registryTableMissing: boolean;
  ttlDays: number;
  now: Date;
};

export type ParsedCliArgs = {
  dryRun: boolean;
  branch: string | null;
  mode: "daily" | "pr-close";
};

export function categorizeSchema(input: CategorizeSchemaInput): SchemaCategory {
  const { registryRow, registryTableMissing, ttlDays, now } = input;

  if (registryTableMissing || registryRow === null) {
    return "orphaned";
  }

  const cutoffMs = ttlDays * 24 * 60 * 60 * 1000;
  const cutoff = new Date(now.getTime() - cutoffMs);

  if (registryRow.lastSeenAt < cutoff) {
    return "stale";
  }

  return "active";
}

const CATEGORIES = [
  "ttl-expired",
  "orphan",
  "orphan-branch",
  "pr-closed",
] as const;

export function buildSummary(counters: CategoryCounters): string {
  const parts = CATEGORIES.map((cat) => {
    const { dropped, kept, errored } = counters[cat];
    return `${cat}[dropped=${dropped} kept=${kept} errored=${errored}]`;
  });
  parts.push(
    `registry-read[errored=${counters.registryReadErrored}]`,
    `deferred=${counters.deferredDrops}`
  );

  return `summary: ${parts.join(" ")}`;
}

export function validateHost(input: {
  pgHost: string | undefined;
  stagePgHost: string | undefined;
}): string | null {
  const { pgHost, stagePgHost } = input;

  if (!pgHost) {
    return "PGHOST is not set";
  }

  if (!stagePgHost) {
    return "STAGE_PGHOST is not set; cannot verify host safety";
  }

  if (pgHost.toLowerCase() !== stagePgHost.toLowerCase()) {
    return `PGHOST (${pgHost}) does not match STAGE_PGHOST (${stagePgHost}); refusing to run against non-stage host`;
  }

  return null;
}

export function deriveBranchSchemaName(
  branchName: string,
  normalize: (ref: string) => string
): string {
  const schemaName = normalize(branchName);

  if (!schemaName.startsWith("preview_")) {
    throw new Error(
      `Normalizer produced a non-preview_ schema name "${schemaName}" for branch "${branchName}"; refusing to proceed`
    );
  }

  return schemaName;
}

export function getBranchModeCounterBucket(
  mode: ParsedCliArgs["mode"]
): CounterBucket {
  return mode === "pr-close" ? "pr-closed" : "orphan-branch";
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    options: {
      "dry-run": { type: "boolean", default: false },
      branch: { type: "string" },
      mode: { type: "string", default: "daily" },
    },
  });

  const rawMode = values.mode as string;
  if (rawMode !== "daily" && rawMode !== "pr-close") {
    throw new Error(
      `Invalid --mode value "${rawMode}"; expected "daily" or "pr-close"`
    );
  }

  return {
    dryRun: values["dry-run"] ?? false,
    branch: values.branch ?? null,
    mode: rawMode,
  };
}

export function computeExitCode(counters: CategoryCounters): 0 | 1 {
  const hasCategoryErrors = CATEGORIES.some((cat) => counters[cat].errored > 0);

  return hasCategoryErrors || counters.registryReadErrored > 0 ? 1 : 0;
}

export function isOrphanGraceElapsed(
  firstObservedAt: Date | null,
  graceHours: number,
  now: Date
): boolean {
  if (firstObservedAt === null) {
    return false;
  }

  const graceMs = graceHours * 60 * 60 * 1000;
  return now.getTime() - firstObservedAt.getTime() > graceMs;
}

export function makeCounters(): CategoryCounters {
  return {
    "ttl-expired": { kept: 0, dropped: 0, errored: 0 },
    orphan: { kept: 0, dropped: 0, errored: 0 },
    "orphan-branch": { kept: 0, dropped: 0, errored: 0 },
    "pr-closed": { kept: 0, dropped: 0, errored: 0 },
    registryReadErrored: 0,
    deferredDrops: 0,
  };
}

export const MERGE_QUEUE_REF_PREFIX = "gh-readonly-queue/";

export const MERGE_QUEUE_SCHEMA_PREFIX = "preview_gh_readonly_queue_";

export function isMergeQueuePreview(input: {
  schemaName: string;
  branch: string | null;
}): boolean {
  const branch = input.branch?.trim();
  if (branch) {
    return branch.startsWith(MERGE_QUEUE_REF_PREFIX);
  }
  return input.schemaName.startsWith(MERGE_QUEUE_SCHEMA_PREFIX);
}
