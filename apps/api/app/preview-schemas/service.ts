import type {
  CategoryCounters,
  CounterBucket,
  SchemaCategory,
} from "@repo/database/scripts/cleanup-preview-schemas-lib";
import {
  categorizeSchema,
  isMergeQueuePreview,
  isOrphanGraceElapsed,
  makeCounters,
} from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { isRetainedEnvironmentSchema } from "@repo/database/scripts/vibe-environment-retention";
import { listAllBranchNames } from "@repo/github";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { PreviewSchemaSourceRepo } from "./constants";
import { dropSchemaForBranch } from "./service/drop-branch";
import type { DropBudget } from "./service/drop-budget";
import {
  createDropBudget,
  deferDropIfExhausted,
  getSweepBudgetMs,
} from "./service/drop-budget";
import { executeDrop, isDropContentionError } from "./service/drop-execution";
import { buildDryRunSummary } from "./service/dry-run-summary";
import {
  cleanupStaleObservationsSafely,
  readObservation,
  readObservations,
  upsertObservations,
} from "./service/orphan-observations";
import { getQueueTtlDays, getQueueTtlHours } from "./service/queue-ttl";
import { listPreviewSchemas, readRegistryRow } from "./service/schema-registry";
import { keepRetainedEnvironmentOutOfSweep } from "./service/vibe-environment-retention";
import type { VibeObjectCleanupReport } from "./service/vibe-object-cleanup";
import {
  summarizeSweep,
  sweepOrphanedVibeObjects,
} from "./service/vibe-object-cleanup";

export type { DropResult } from "./service/drop-branch";

type SchemaDecision = {
  schemaName: string;
  category: SchemaCategory;
  branch: string | null;
  isQueuePreview: boolean;
  isRetainedEnvironment: boolean;
  lastSeenAt: Date | null;
};

export type SweepResult = {
  summary: string;
  counters: CategoryCounters;
  vibeObjects: VibeObjectCleanupReport;
  exitCode: 0 | 1;
};

export type DryRunResult = {
  summary: string;
  wouldDropStale: string[];
  wouldDropOrphaned: string[];
  wouldDropOrphanBranch: string[];
  wouldKeepInGrace: string[];
  withheldByMassDropCap: string[];
  keptActive: string[];
  counters: CategoryCounters;
};

async function isStillDroppable(
  schemaName: string,
  observedLastSeenAt: Date | null
): Promise<boolean> {
  try {
    const { registryRow } = await readRegistryRow(schemaName);

    if (isRetainedEnvironmentSchema(schemaName, registryRow?.branch ?? null)) {
      return false;
    }

    if (observedLastSeenAt === null) {
      return registryRow === null;
    }

    return (
      registryRow !== null &&
      registryRow.lastSeenAt.getTime() <= observedLastSeenAt.getTime()
    );
  } catch (err) {
    log.warn(
      "[preview-schema-cleanup] Skipping drop: could not re-verify registry row",
      { schemaName, error: parseError(err) }
    );
    return false;
  }
}

async function categorizeAllSchemas(
  schemaNames: string[],
  ttlDays: number,
  queueTtlDays: number,
  now: Date,
  counters: CategoryCounters
): Promise<SchemaDecision[]> {
  const decisions: SchemaDecision[] = [];

  for (const schemaName of schemaNames) {
    let registryRow: { lastSeenAt: Date; branch: string | null } | null;
    let registryTableMissing: boolean;
    try {
      ({ registryRow, registryTableMissing } =
        await readRegistryRow(schemaName));
    } catch (err) {
      log.warn(
        "[preview-schema-cleanup] Skipping schema: registry read error",
        {
          schemaName,
          error: parseError(err),
        }
      );
      counters.registryReadErrored += 1;
      continue;
    }

    const branch = registryRow?.branch ?? null;
    const isQueuePreview = isMergeQueuePreview({ schemaName, branch });

    const category = keepRetainedEnvironmentOutOfSweep(
      categorizeSchema({
        schemaName,
        registryRow,
        registryTableMissing,
        ttlDays: isQueuePreview ? queueTtlDays : ttlDays,
        now,
      }),
      schemaName,
      branch
    );

    decisions.push({
      schemaName,
      category,
      branch,
      isQueuePreview,
      isRetainedEnvironment: isRetainedEnvironmentSchema(schemaName, branch),
      lastSeenAt: registryRow?.lastSeenAt ?? null,
    });
  }

  return decisions;
}

const FALLBACK_TTL_DAYS = 7;
const FALLBACK_GRACE_HOURS = 48;
const BRANCH_AWARE_MASS_DROP_MIN_CANDIDATES = 10;
const BRANCH_AWARE_MASS_DROP_MAX_FRACTION = 0.5;

function getDefaultTtlDays(): number {
  const raw = process.env.PREVIEW_SCHEMA_TTL_DAYS;
  if (raw === undefined || raw === "") {
    return FALLBACK_TTL_DAYS;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : FALLBACK_TTL_DAYS;
}

function getDefaultGraceHours(): number {
  const raw = process.env.PREVIEW_ORPHAN_GRACE_HOURS;
  if (raw === undefined || raw === "") {
    return FALLBACK_GRACE_HOURS;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : FALLBACK_GRACE_HOURS;
}

export const previewSchemaCleanupService = {
  async runDailySweep(ttlDays = getDefaultTtlDays()): Promise<SweepResult> {
    const counters = makeCounters();
    const now = new Date();
    const graceHours = getDefaultGraceHours();
    const queueTtlHours = getQueueTtlHours();
    const budget = createDropBudget(getSweepBudgetMs());

    const schemaNames = await listPreviewSchemas();

    if (schemaNames.length === 0) {
      await cleanupStaleObservationsSafely(counters);
      const vibeObjects = await sweepOrphanedVibeObjects(budget);
      return {
        counters,
        vibeObjects,
        ...summarizeSweep(counters, vibeObjects),
      };
    }

    log.info("[preview-schema-cleanup] Starting daily sweep", {
      total: schemaNames.length,
      ttlDays,
      queueTtlHours,
      graceHours,
    });

    const liveBranches = await fetchLiveBranches();

    const decisions = await categorizeAllSchemas(
      schemaNames,
      ttlDays,
      getQueueTtlDays(),
      now,
      counters
    );

    const {
      stale: staleSchemas,
      orphaned: orphanedSchemas,
      active: activeSchemas,
      orphanBranch: orphanBranchSchemas,
      withheldByMassDropCap,
    } = partitionDecisionsWithBranch(decisions, liveBranches);

    log.info("[preview-schema-cleanup] Categorized schemas", {
      stale: staleSchemas.length,
      orphaned: orphanedSchemas.length,
      active: activeSchemas.length,
      orphanBranch: orphanBranchSchemas.length,
      withheldByMassDropCap: withheldByMassDropCap.length,
    });

    const observedLastSeen = new Map(
      decisions.map((d) => [d.schemaName, d.lastSeenAt])
    );

    await dropSchemas(
      staleSchemas,
      counters,
      "ttl-expired",
      "stale",
      budget,
      observedLastSeen
    );

    await processOrphansWithGrace(
      orphanedSchemas,
      counters,
      graceHours,
      now,
      budget
    );
    await dropSchemas(
      orphanBranchSchemas,
      counters,
      "orphan-branch",
      "orphan-branch",
      budget,
      observedLastSeen
    );

    counters["ttl-expired"].kept += activeSchemas.length;
    counters["orphan-branch"].kept += withheldByMassDropCap.length;

    await cleanupStaleObservationsSafely(counters);

    const vibeObjects = await sweepOrphanedVibeObjects(budget);
    const { summary, exitCode } = summarizeSweep(counters, vibeObjects);

    log.info(`[preview-schema-cleanup] ${summary}`, { exitCode });

    return { summary, counters, vibeObjects, exitCode };
  },

  dropSchemaForBranch,

  async runDryRun(ttlDays = getDefaultTtlDays()): Promise<DryRunResult> {
    const counters = makeCounters();
    const now = new Date();
    const graceHours = getDefaultGraceHours();

    const schemaNames = await listPreviewSchemas();

    if (schemaNames.length === 0) {
      const summary = buildDryRunSummary({
        wouldDropStale: [],
        wouldDropOrphaned: [],
        wouldDropOrphanBranch: [],
        wouldKeepInGrace: [],
        withheldByMassDropCap: [],
        keptActive: [],
        counters,
      });
      return {
        summary,
        wouldDropStale: [],
        wouldDropOrphaned: [],
        wouldDropOrphanBranch: [],
        wouldKeepInGrace: [],
        withheldByMassDropCap: [],
        keptActive: [],
        counters,
      };
    }

    const liveBranches = await fetchLiveBranches();

    const decisions = await categorizeAllSchemas(
      schemaNames,
      ttlDays,
      getQueueTtlDays(),
      now,
      counters
    );

    const {
      stale: wouldDropStale,
      orphaned: allOrphaned,
      active: keptActive,
      orphanBranch: wouldDropOrphanBranch,
      withheldByMassDropCap,
    } = partitionDecisionsWithBranch(decisions, liveBranches);

    const wouldDropOrphaned: string[] = [];
    const wouldKeepInGrace: string[] = [];

    for (const schemaName of allOrphaned) {
      try {
        const observation = await readObservation(schemaName);
        const firstObservedAt = observation?.firstObservedAt ?? null;
        if (isOrphanGraceElapsed(firstObservedAt, graceHours, now)) {
          wouldDropOrphaned.push(schemaName);
        } else {
          wouldKeepInGrace.push(schemaName);
        }
      } catch (err) {
        log.error(
          "[preview-schema-cleanup] Failed to read orphan observation during dry-run",
          { schemaName, error: parseError(err) }
        );
        counters.orphan.errored += 1;
        wouldKeepInGrace.push(schemaName);
      }
    }

    counters["ttl-expired"].kept = keptActive.length;
    counters["orphan-branch"].kept = withheldByMassDropCap.length;

    const summary = buildDryRunSummary({
      wouldDropStale,
      wouldDropOrphaned,
      wouldDropOrphanBranch,
      wouldKeepInGrace,
      withheldByMassDropCap,
      keptActive,
      counters,
    });

    log.info(`[preview-schema-cleanup] ${summary}`, {
      wouldDropStale: wouldDropStale.slice(0, 5),
      wouldDropOrphaned: wouldDropOrphaned.slice(0, 5),
      wouldDropOrphanBranch: wouldDropOrphanBranch.slice(0, 5),
      wouldKeepInGrace: wouldKeepInGrace.slice(0, 5),
      withheldByMassDropCap: withheldByMassDropCap.slice(0, 5),
      keptActive: keptActive.slice(0, 5),
    });

    return {
      summary,
      wouldDropStale,
      wouldDropOrphaned,
      wouldDropOrphanBranch,
      wouldKeepInGrace,
      withheldByMassDropCap,
      keptActive,
      counters,
    };
  },
};

async function fetchLiveBranches(): Promise<Set<string> | null> {
  try {
    const branchNames = await listAllBranchNames(
      PreviewSchemaSourceRepo.owner,
      PreviewSchemaSourceRepo.name
    );
    if (branchNames.length === 0) {
      log.warn(
        "[preview-schema-cleanup] GitHub returned zero branches; skipping branch-aware pass"
      );
      return null;
    }
    return new Set(branchNames);
  } catch (err) {
    log.warn(
      "[preview-schema-cleanup] GitHub branch fetch failed; skipping branch-aware pass",
      { error: parseError(err) }
    );
    return null;
  }
}

function partitionDecisionsWithBranch(
  decisions: SchemaDecision[],
  liveBranches: Set<string> | null
): {
  stale: string[];
  orphaned: string[];
  orphanBranch: string[];
  active: string[];
  withheldByMassDropCap: string[];
} {
  const stale: string[] = [];
  const orphaned: string[] = [];
  const activeDecisions: Array<SchemaDecision & { isOrphanBranch: boolean }> =
    [];
  const orphanBranch: string[] = [];
  const active: string[] = [];
  const withheldByMassDropCap: string[] = [];

  for (const d of decisions) {
    if (d.category === "stale") {
      stale.push(d.schemaName);
    } else if (d.category === "orphaned") {
      orphaned.push(d.schemaName);
    } else {
      activeDecisions.push({
        ...d,
        isOrphanBranch:
          !sitsOutBranchAwarePass(d) &&
          liveBranches !== null &&
          d.branch !== null &&
          !liveBranches.has(d.branch),
      });
    }
  }

  const branchAwareCandidateCount =
    liveBranches === null
      ? 0
      : activeDecisions.filter(
          (d) => !sitsOutBranchAwarePass(d) && d.branch !== null
        ).length;
  const orphanBranchCandidateCount = activeDecisions.filter(
    (d) => d.isOrphanBranch
  ).length;
  const skipBranchAwarePass = exceedsBranchAwareMassDropCap({
    branchAwareCandidateCount,
    orphanBranchCandidateCount,
  });

  if (skipBranchAwarePass) {
    log.warn(
      "[preview-schema-cleanup] Skipping branch-aware pass: orphan-branch candidates exceed mass-drop cap",
      {
        branchAwareCandidateCount,
        orphanBranchCandidateCount,
        queuePreviewsExcluded: activeDecisions.filter((d) => d.isQueuePreview)
          .length,
        maxFraction: BRANCH_AWARE_MASS_DROP_MAX_FRACTION,
      }
    );
  }

  for (const d of activeDecisions) {
    if (d.isOrphanBranch && skipBranchAwarePass) {
      withheldByMassDropCap.push(d.schemaName);
    } else if (d.isOrphanBranch) {
      orphanBranch.push(d.schemaName);
    } else {
      active.push(d.schemaName);
    }
  }

  return { stale, orphaned, orphanBranch, active, withheldByMassDropCap };
}

function exceedsBranchAwareMassDropCap({
  branchAwareCandidateCount,
  orphanBranchCandidateCount,
}: {
  branchAwareCandidateCount: number;
  orphanBranchCandidateCount: number;
}): boolean {
  if (branchAwareCandidateCount < BRANCH_AWARE_MASS_DROP_MIN_CANDIDATES) {
    return false;
  }

  return (
    orphanBranchCandidateCount / branchAwareCandidateCount >
    BRANCH_AWARE_MASS_DROP_MAX_FRACTION
  );
}

async function dropSchemas(
  schemaNames: string[],
  counters: CategoryCounters,
  bucket: CounterBucket,
  label: string,
  budget: DropBudget,
  observedLastSeen: Map<string, Date | null>
): Promise<void> {
  for (const schemaName of schemaNames) {
    if (deferDropIfExhausted(budget, counters)) {
      continue;
    }

    if (
      !(await isStillDroppable(
        schemaName,
        observedLastSeen.get(schemaName) ?? null
      ))
    ) {
      log.info(
        `[preview-schema-cleanup] Skipped ${label} schema: retention policy or registry changed since classification`,
        { schemaName }
      );
      counters[bucket].kept += 1;
      continue;
    }

    try {
      await executeDrop(schemaName);
      log.info(`[preview-schema-cleanup] Dropped ${label} schema`, {
        schemaName,
      });
      counters[bucket].dropped += 1;
    } catch (err) {
      if (isDropContentionError(err)) {
        log.info(
          `[preview-schema-cleanup] Skipped ${label} schema: still in use (lock/statement timeout)`,
          { schemaName }
        );
        counters[bucket].kept += 1;
        continue;
      }
      log.error(`[preview-schema-cleanup] Failed to drop ${label} schema`, {
        schemaName,
        error: parseError(err),
      });
      counters[bucket].errored += 1;
    }
  }
}

async function processOrphansWithGrace(
  orphanedSchemas: string[],
  counters: CategoryCounters,
  graceHours: number,
  now: Date,
  budget: DropBudget
): Promise<void> {
  if (orphanedSchemas.length === 0) {
    return;
  }

  let observations: Map<string, Date>;
  try {
    observations = await readObservations(orphanedSchemas);
    await upsertObservations(orphanedSchemas);
  } catch (err) {
    log.error(
      "[preview-schema-cleanup] Failed to process orphan schema observations",
      { orphanCount: orphanedSchemas.length, error: parseError(err) }
    );
    counters.orphan.errored += orphanedSchemas.length;
    return;
  }

  for (const schemaName of orphanedSchemas) {
    const firstObservedAt = observations.get(schemaName) ?? null;

    if (!isOrphanGraceElapsed(firstObservedAt, graceHours, now)) {
      log.info(
        "[preview-schema-cleanup] Orphan schema kept (within grace window)",
        { schemaName, firstObservedAt }
      );
      counters.orphan.kept += 1;
      continue;
    }

    if (deferDropIfExhausted(budget, counters)) {
      continue;
    }

    if (!(await isStillDroppable(schemaName, null))) {
      log.info(
        "[preview-schema-cleanup] Skipped orphan schema: retention policy or registry changed since classification",
        { schemaName }
      );
      counters.orphan.kept += 1;
      continue;
    }

    try {
      await executeDrop(schemaName);
      log.info(
        "[preview-schema-cleanup] Dropped orphan schema (grace elapsed)",
        { schemaName }
      );
      counters.orphan.dropped += 1;
    } catch (dropErr) {
      if (isDropContentionError(dropErr)) {
        log.info(
          "[preview-schema-cleanup] Skipped orphan schema: still in use (lock/statement timeout)",
          { schemaName }
        );
        counters.orphan.kept += 1;
        continue;
      }
      log.error("[preview-schema-cleanup] Failed to drop orphan schema", {
        schemaName,
        error: parseError(dropErr),
      });
      counters.orphan.errored += 1;
    }
  }
}

function sitsOutBranchAwarePass(decision: SchemaDecision): boolean {
  return decision.isQueuePreview || decision.isRetainedEnvironment;
}
