import { Prisma, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  peekStoredValueClaims,
  runStoredValueBatch,
  STORED_VALUE_BATCH_TRANSACTION_TIMEOUT_MS,
  StoredValueBatchOutcome,
  type StoredValueBatchRequest,
  type StoredValueClaim,
} from "./drain-batch";
import {
  bisectStoredValueTargets,
  classifyStoredValueFailure,
  endsStoredValuePass,
  recordStoredValueFailure,
  StoredValueFailureClass,
} from "./drain-failure";
import {
  logDatabaseUnavailable,
  logResolveFailed,
  logSchemaNotApplied,
} from "./drain-log";
import {
  peekStoredValueMarkId,
  resolveStoredValueMarks,
  STORED_VALUE_RESOLVE_LIMIT,
  type StoredValueMarkScope,
} from "./drain-resolve";
import { STORED_VALUES } from "./registry";
import type { StoredValue } from "./stored-value-types";
export async function drainStoredValues(
  options: StoredValueDrainOptions
): Promise<StoredValueDrainSummary> {
  const startedAt = Date.now();
  const budgetEndsAt = startedAt + options.budgetMs;
  const deadline = budgetEndsAt - STORED_VALUE_BATCH_TRANSACTION_TIMEOUT_MS;
  const summary = emptySummary();
  try {
    await resolveUntilDrained(
      { valueKeys: STORED_VALUES.map((value) => value.key) },
      deadline,
      budgetEndsAt,
      summary
    );
    const watermark = await readDirtyWatermark();
    const run: DrainRun = {
      watermark,
      excluded: new Set(),
      deadline,
    };
    await drainValuesInTurn(run, summary);
  } catch (error) {
    const { failureClass, code } = classifyStoredValueFailure(error);
    if (failureClass === StoredValueFailureClass.SchemaNotApplied) {
      summary.schemaNotApplied = true;
      logSchemaNotApplied({ errorCode: code });
    } else if (failureClass === StoredValueFailureClass.Unavailable) {
      summary.databaseUnavailable = true;
      logDatabaseUnavailable({ errorCode: code });
    } else {
      throw error;
    }
  }
  summary.durationMs = Date.now() - startedAt;
  return summary;
}

export type StoredValueDrainOptions = {
  budgetMs: number;
};

export type StoredValueDrainSummary = {
  marksResolved: number;
  resolveFailures: number;
  batches: number;
  targetsRecomputed: number;
  targetsSkipped: number;
  targetsFailed: number;
  targetsParked: number;
  slotsBusy: boolean;
  schemaNotApplied: boolean;
  databaseUnavailable: boolean;
  durationMs: number;
};

export async function readDirtyWatermark(): Promise<string> {
  const [row] = await withDb((db) =>
    db.$queryRaw<{ watermark: string }[]>(Prisma.sql`
      SELECT COALESCE(max(dirty_seq), 0)::text AS watermark FROM stored_value_queue
    `)
  );
  return row?.watermark ?? "0";
}

type DrainRun = {
  watermark: string;
  excluded: Set<string>;
  deadline: number;
};

async function resolveUntilDrained(
  scope: StoredValueMarkScope,
  deadline: number,
  budgetEndsAt: number,
  summary: StoredValueDrainSummary
): Promise<void> {
  let limit = STORED_VALUE_RESOLVE_LIMIT;
  const skippedMarkIds: string[] = [];
  while (
    Date.now() < deadline &&
    summary.resolveFailures < MAX_RESOLVE_FAILURES_PER_RUN
  ) {
    const attempt = { ...scope, limit, skippedMarkIds };
    try {
      const { marks } = await resolveStoredValueMarks(
        attempt,
        budgetEndsAt - Date.now()
      );
      summary.marksResolved += marks;
      if (marks < limit) {
        return;
      }
    } catch (error) {
      const { failureClass, code } = classifyStoredValueFailure(error);
      if (endsStoredValuePass(failureClass)) {
        throw error;
      }
      summary.resolveFailures += 1;
      const skippedMarkId =
        limit === 1 ? await peekStoredValueMarkId(attempt) : undefined;
      logResolveFailed({ errorCode: code, limit, skippedMarkId });
      if (limit > 1) {
        limit = Math.max(1, Math.floor(limit / RESOLVE_LIMIT_SHRINK));
      } else if (skippedMarkId === undefined) {
        return;
      } else {
        skippedMarkIds.push(skippedMarkId);
        limit = STORED_VALUE_RESOLVE_LIMIT;
      }
    }
  }
}

async function drainValuesInTurn(
  run: DrainRun,
  summary: StoredValueDrainSummary
): Promise<void> {
  let pending = STORED_VALUES;
  while (pending.length > 0) {
    const undrained: StoredValue[] = [];
    for (const value of pending) {
      const outcome = await runBatchOrBisect(value, run, summary, undefined);
      if (outcome === PassOutcome.Stop) {
        return;
      }
      if (outcome === PassOutcome.Continue) {
        undrained.push(value);
      }
    }
    pending = undrained;
  }
}

const PassOutcome = {
  Continue: "continue",
  Drained: "drained",
  Stop: "stop",
} as const;
type PassOutcome = (typeof PassOutcome)[keyof typeof PassOutcome];

async function runBatchOrBisect(
  value: StoredValue,
  run: DrainRun,
  summary: StoredValueDrainSummary,
  only: readonly StoredValueClaim[] | undefined,
  heldElsewhere: readonly string[] = []
): Promise<PassOutcome> {
  if (Date.now() >= run.deadline) {
    return PassOutcome.Stop;
  }
  const request: StoredValueBatchRequest = {
    value,
    watermark: run.watermark,
    excluded: [
      ...run.excluded,
      ...heldElsewhere.map((target) => `${value.key}:${target}`),
    ],
    only: only?.map((claim) => claim.targetKey),
    perOrganization: Math.ceil(value.batchSize / 2),
  };
  try {
    const result = await runStoredValueBatch(request);
    if (result.kind === StoredValueBatchOutcome.NoSlot) {
      summary.slotsBusy = true;
      return PassOutcome.Stop;
    }
    if (result.kind === StoredValueBatchOutcome.Empty) {
      return await claimPastHeldRows(
        request,
        run,
        summary,
        only,
        heldElsewhere
      );
    }
    summary.batches += 1;
    summary.targetsRecomputed += result.recomputed;
    summary.targetsSkipped += result.skipped.length;
    for (const target of result.skipped) {
      run.excluded.add(`${value.key}:${target}`);
    }
    return PassOutcome.Continue;
  } catch (error) {
    if (endsStoredValuePass(classifyStoredValueFailure(error).failureClass)) {
      throw error;
    }
    return await bisectFailedBatch(request, run, summary, only, error);
  }
}

async function claimPastHeldRows(
  request: StoredValueBatchRequest,
  run: DrainRun,
  summary: StoredValueDrainSummary,
  only: readonly StoredValueClaim[] | undefined,
  heldElsewhere: readonly string[]
): Promise<PassOutcome> {
  if (only !== undefined || heldElsewhere.length > 0) {
    return PassOutcome.Drained;
  }
  const held = await peekStoredValueClaims(request);
  if (held.length === 0) {
    return PassOutcome.Drained;
  }
  return await runBatchOrBisect(
    request.value,
    run,
    summary,
    undefined,
    held.map((claim) => claim.targetKey)
  );
}

async function bisectFailedBatch(
  request: StoredValueBatchRequest,
  run: DrainRun,
  summary: StoredValueDrainSummary,
  only: readonly StoredValueClaim[] | undefined,
  error: unknown
): Promise<PassOutcome> {
  const { value } = request;
  const failed = only ?? (await peekStoredValueClaims(request));
  const [single] = failed;
  if (failed.length === 1 && single) {
    const { code } = classifyStoredValueFailure(error);
    log.warn("[stored-values] target recompute failed", {
      valueKey: value.key,
      targetKey: single.targetKey,
      organizationId: single.organizationId,
      error: parseError(error),
    });
    run.excluded.add(`${value.key}:${single.targetKey}`);
    summary.targetsFailed += 1;
    const { parked } = await recordStoredValueFailure(single, code);
    summary.targetsParked += parked ? 1 : 0;
    return PassOutcome.Continue;
  }
  if (failed.length === 0) {
    return PassOutcome.Drained;
  }
  for (const half of bisectStoredValueTargets(failed)) {
    const outcome = await runBatchOrBisect(value, run, summary, half);
    if (outcome === PassOutcome.Stop) {
      return outcome;
    }
  }
  return PassOutcome.Continue;
}

function emptySummary(): StoredValueDrainSummary {
  return {
    marksResolved: 0,
    resolveFailures: 0,
    batches: 0,
    targetsRecomputed: 0,
    targetsSkipped: 0,
    targetsFailed: 0,
    targetsParked: 0,
    slotsBusy: false,
    schemaNotApplied: false,
    databaseUnavailable: false,
    durationMs: 0,
  };
}

const MAX_RESOLVE_FAILURES_PER_RUN = 8;
const RESOLVE_LIMIT_SHRINK = 10;
