import { DeliveryMatchOutcome } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  fetchDeliverySegment,
  type PenseroRequestCredential,
  SegmentCompleteness,
} from "@repo/pensero/delivery-client";
import { toIsoDateOnly } from "@/lib/date-only";
import {
  listPenseroConfiguredOrganizations,
  withOrgPenseroCredential,
} from "@/lib/delivery-points/pensero-credential-resolver";
import {
  type DeliveryBackfillOptions,
  type DeliveryBackfillReport,
  runPenseroDeliveryBackfill,
} from "@/lib/delivery-points/pensero-delivery-backfill";
import {
  degradedReasonForCompleteness,
  emitPenseroBackfillDayFailed,
  emitPenseroBackfillDegraded,
  emitPenseroBackfillRun,
  PenseroBackfillDegradedReason,
  type PenseroBackfillOutcomeCounts,
} from "@/lib/observability/pensero-backfill-metrics";
import {
  advanceBackwardCursor,
  advanceRecheckCursor,
  BackfillDayReason,
  type BackwardDayAttempt,
  DEFAULT_BACKWARD_DAYS_PER_RUN,
  DEFAULT_MAX_DAYS_PER_RUN,
  type PlannedBackfillDay,
  planBackfillDays,
} from "./day-plan";
import {
  type FailedUnit,
  type FailureReasonSummary,
  FailureSummaryScope,
  formatFailureSummary,
  summarizeFailureReasons,
} from "./failure-reason";
import {
  readOrganizationBackfillState,
  recordBackfillDayAttempt,
  writeBackfillCursors,
} from "./ledger";

const ATTEMPTED_DAY_READ_LIMIT = 400;

const DEFAULT_SWEEP_BUDGET_MS = 240_000;

const SINGLE_DAY_LOOKBACK = 1;
const SINGLE_DAY_SEGMENT = 1;
const SINGLE_DAY_MAX_SEGMENTS = 1;

export type PenseroBackfillSweepSummary = {
  readonly organizationsConsidered: number;
  readonly organizationsSwept: number;
  readonly organizationsFailed: number;
  readonly organizationsDeferred: number;
  readonly daysAttempted: number;
  readonly daysSucceeded: number;
  readonly daysFailed: number;
  readonly rowsWritten: number;
  readonly continuationPending: boolean;
  readonly degraded: boolean;
  readonly dayFailureSummary: FailureReasonSummary | null;
};

export type PenseroDeliveryValidationSummary = {
  readonly organizationsConsidered: number;
  readonly organizationsValidated: number;
  readonly organizationsSkipped: number;
  readonly organizationsFailed: number;
  readonly organizationsDeferred: number;
  readonly rowsSeen: number;
  readonly continuationPending: boolean;
  readonly degraded: boolean;
  readonly organizationFailureSummary: FailureReasonSummary | null;
};

export type PenseroDeliveryValidationOptions = {
  readonly now: Date;
  readonly budgetMs?: number;
  readonly elapsedNowMs?: () => number;
};

export type PenseroBackfillSweepOptions = {
  readonly now: Date;
  readonly maxDaysPerOrganization?: number;
  readonly backwardDaysPerRun?: number;
  readonly runBackfill?: (
    options: DeliveryBackfillOptions
  ) => Promise<DeliveryBackfillReport>;
  readonly budgetMs?: number;
  readonly elapsedNowMs?: () => number;
};

export async function validatePenseroDeliveryBackfill(
  options: PenseroDeliveryValidationOptions
): Promise<PenseroDeliveryValidationSummary> {
  const organizations = await listPenseroConfiguredOrganizations();
  const today = toIsoDateOnly(options.now);
  const organizationFailures: FailedUnit[] = [];
  const isPastDeadline = createDeadline(
    options.elapsedNowMs ?? Date.now,
    clampBudgetMs(options.budgetMs)
  );

  let organizationsValidated = 0;
  let organizationsSkipped = 0;
  let organizationsFailed = 0;
  let organizationsDeferred = 0;
  let rowsSeen = 0;
  let continuationPending = false;

  for (const organization of organizations) {
    if (isPastDeadline()) {
      organizationsDeferred += 1;
      continue;
    }
    try {
      const result = await withOrgPenseroCredential(
        organization.organizationId,
        async (credential) =>
          await fetchDeliverySegment({
            startDate: today,
            endDate: today,
            teamIdentifiers: organization.teamIdentifiers,
            credential,
          })
      );
      if (!result) {
        organizationsSkipped += 1;
        continue;
      }
      organizationsValidated += 1;
      rowsSeen += result.segment.rows.length;
      continuationPending =
        continuationPending ||
        result.completeness === SegmentCompleteness.TruncationSignalled;
    } catch (error) {
      organizationsFailed += 1;
      organizationFailures.push({
        organizationId: organization.organizationId,
        reason: parseError(error),
      });
    }
  }

  return {
    organizationsConsidered: organizations.length,
    organizationsValidated,
    organizationsSkipped,
    organizationsFailed,
    organizationsDeferred,
    rowsSeen,
    continuationPending,
    degraded:
      organizationsFailed > 0 ||
      continuationPending ||
      organizationsDeferred > 0,
    organizationFailureSummary: summarizeFailureReasons(organizationFailures),
  };
}

export async function sweepPenseroDeliveryBackfill(
  options: PenseroBackfillSweepOptions
): Promise<PenseroBackfillSweepSummary> {
  const organizations = await listPenseroConfiguredOrganizations();
  const budgetMs = clampBudgetMs(options.budgetMs);
  const isPastDeadline = createDeadline(
    options.elapsedNowMs ?? Date.now,
    budgetMs
  );

  let organizationsSwept = 0;
  let organizationsFailed = 0;
  let organizationsDeferred = 0;
  let daysAttempted = 0;
  let daysSucceeded = 0;
  let daysFailed = 0;
  let rowsWritten = 0;
  let continuationPending = false;
  let degraded = false;
  const dayFailures: FailedUnit[] = [];

  for (const organization of organizations) {
    if (isPastDeadline()) {
      organizationsDeferred += 1;
      continuationPending = true;
      emitPenseroBackfillDegraded({
        orgId: organization.organizationId,
        reason: PenseroBackfillDegradedReason.SweepBudgetExhausted,
      });
      continue;
    }
    try {
      const result = await sweepOrganization(organization, options, {
        isPastDeadline,
      });
      organizationsSwept += 1;
      daysAttempted += result.daysAttempted;
      daysSucceeded += result.daysSucceeded;
      daysFailed += result.daysFailed;
      rowsWritten += result.rowsWritten;
      dayFailures.push(...result.dayFailures);
      continuationPending = continuationPending || result.continuationPending;
      degraded = degraded || result.degraded;
    } catch (error) {
      organizationsFailed += 1;
      degraded = true;
      log.error("[backfill-pensero-delivery] Organization sweep failed", {
        organizationId: organization.organizationId,
        error: parseError(error),
      });
    }
  }

  if (organizationsDeferred > 0) {
    log.info("[backfill-pensero-delivery] Sweep budget exhausted", {
      organizationsDeferred,
      budgetMs,
    });
  }

  return {
    organizationsConsidered: organizations.length,
    organizationsSwept,
    organizationsFailed,
    organizationsDeferred,
    daysAttempted,
    daysSucceeded,
    daysFailed,
    rowsWritten,
    continuationPending,
    degraded,
    dayFailureSummary: summarizeFailureReasons(dayFailures),
  };
}

function clampBudgetMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_SWEEP_BUDGET_MS;
  }
  return Math.max(1, Math.floor(value));
}

function createDeadline(
  elapsedNowMs: () => number,
  budgetMs: number
): () => boolean {
  const deadlineMs = elapsedNowMs() + budgetMs;
  return () => elapsedNowMs() >= deadlineMs;
}

type OrganizationSweepResult = {
  daysAttempted: number;
  daysSucceeded: number;
  daysFailed: number;
  rowsWritten: number;
  dayFailures: FailedUnit[];
  continuationPending: boolean;
  degraded: boolean;
};

async function sweepOrganization(
  organization: { organizationId: string; teamIdentifiers: readonly string[] },
  options: PenseroBackfillSweepOptions,
  budget: { isPastDeadline: () => boolean }
): Promise<OrganizationSweepResult> {
  const { organizationId } = organization;
  const state = await readOrganizationBackfillState(
    organizationId,
    ATTEMPTED_DAY_READ_LIMIT
  );
  const plan = planBackfillDays({
    today: options.now,
    cursors: state.cursors,
    attemptedDays: state.attemptedDays,
    maxDays: options.maxDaysPerOrganization ?? DEFAULT_MAX_DAYS_PER_RUN,
    backwardDaysPerRun:
      options.backwardDaysPerRun ?? DEFAULT_BACKWARD_DAYS_PER_RUN,
  });

  const runBackfill = options.runBackfill ?? runPenseroDeliveryBackfill;
  const tallies = emptyDayTallies(organizationId);

  let budgetStoppedDays = false;
  const swept = await withOrgPenseroCredential(
    organizationId,
    async (credential) => {
      for (const planned of plan.days) {
        if (budget.isPastDeadline()) {
          budgetStoppedDays = true;
          break;
        }
        foldDayResult(
          tallies,
          planned,
          await attemptDay({
            organizationId,
            teamIdentifiers: organization.teamIdentifiers,
            credential,
            planned,
            now: options.now,
            runBackfill,
          })
        );
      }
      return true;
    }
  );

  if (swept === null) {
    return {
      daysAttempted: 0,
      daysSucceeded: 0,
      daysFailed: 0,
      rowsWritten: 0,
      dayFailures: [],
      continuationPending: false,
      degraded: false,
    };
  }

  await writeBackfillCursors(organizationId, {
    backwardCursor: advanceBackwardCursor(
      state.cursors.backwardCursor,
      tallies.backwardAttempts
    ),
    recheckCursor: advanceRecheckCursor(
      state.cursors.recheckCursor,
      tallies.recheckedDays
    ),
  });

  const continuationPending = plan.continuationPending || budgetStoppedDays;
  if (continuationPending) {
    emitPenseroBackfillDegraded({
      orgId: organizationId,
      reason: PenseroBackfillDegradedReason.ContinuationPending,
    });
  }

  emitPenseroBackfillRun({
    orgId: organizationId,
    daysAttempted: tallies.daysAttempted,
    daysSucceeded: tallies.daysSucceeded,
    daysFailed: tallies.daysFailed,
    rowsWritten: tallies.rowsWritten,
    artifactAssociationsWritten: tallies.artifactAssociationsWritten,
    peopleUnbridged: tallies.peopleUnbridged,
    outcomeCounts: tallies.outcomeCounts,
  });

  return {
    daysAttempted: tallies.daysAttempted,
    daysSucceeded: tallies.daysSucceeded,
    daysFailed: tallies.daysFailed,
    rowsWritten: tallies.rowsWritten,
    dayFailures: tallies.dayFailures,
    continuationPending,
    degraded: tallies.degraded,
  };
}

type DayAttemptResult = {
  succeeded: boolean;
  degraded: boolean;
  report: DeliveryBackfillReport | null;
  failureReason: string | null;
};

async function attemptDay(input: {
  organizationId: string;
  teamIdentifiers: readonly string[];
  credential: PenseroRequestCredential;
  planned: PlannedBackfillDay;
  now: Date;
  runBackfill: (
    options: DeliveryBackfillOptions
  ) => Promise<DeliveryBackfillReport>;
}): Promise<DayAttemptResult> {
  const { organizationId, planned } = input;
  try {
    const report = await input.runBackfill({
      organizationId,
      teamIdentifiers: input.teamIdentifiers,
      credential: input.credential,
      endDate: new Date(`${planned.day}T00:00:00.000Z`),
      lookbackDays: SINGLE_DAY_LOOKBACK,
      segmentDays: SINGLE_DAY_SEGMENT,
      maxSegments: SINGLE_DAY_MAX_SEGMENTS,
    });

    const failedSegment = report.segmentsFailed.at(0);
    if (failedSegment) {
      return await failDay({
        organizationId,
        day: planned.day,
        now: input.now,
        reason: failedSegment.error,
      });
    }

    if (report.planTruncated) {
      emitPenseroBackfillDegraded({
        orgId: organizationId,
        reason: PenseroBackfillDegradedReason.PlanTruncated,
      });
      return await failDay({
        organizationId,
        day: planned.day,
        now: input.now,
        reason: PenseroBackfillDegradedReason.PlanTruncated,
      });
    }

    const degradedReason = degradedReasonForCompleteness(report.completeness);
    if (degradedReason) {
      emitPenseroBackfillDegraded({
        orgId: organizationId,
        reason: degradedReason,
      });
    }

    await recordBackfillDayAttempt(organizationId, input.now, {
      day: planned.day,
      succeeded: true,
      failureReason: null,
      rowsWritten: report.rowsWritten,
    });

    return {
      succeeded: true,
      degraded: report.completeness !== SegmentCompleteness.Unverified,
      report,
      failureReason: null,
    };
  } catch (error) {
    return await failDay({
      organizationId,
      day: planned.day,
      now: input.now,
      reason: parseError(error),
    });
  }
}

async function failDay(input: {
  organizationId: string;
  day: string;
  now: Date;
  reason: string;
}): Promise<DayAttemptResult> {
  await recordBackfillDayAttempt(input.organizationId, input.now, {
    day: input.day,
    succeeded: false,
    failureReason: input.reason,
    rowsWritten: 0,
  });
  emitPenseroBackfillDayFailed({
    orgId: input.organizationId,
    day: input.day,
  });
  log.error("[backfill-pensero-delivery] Day fetch failed", {
    organizationId: input.organizationId,
    day: input.day,
    error: input.reason,
  });
  return {
    succeeded: false,
    degraded: true,
    report: null,
    failureReason: input.reason,
  };
}

function emptyOutcomeCounts(): PenseroBackfillOutcomeCounts {
  return {
    [DeliveryMatchOutcome.MATCHED]: 0,
    [DeliveryMatchOutcome.NO_COUNTERPART]: 0,
    [DeliveryMatchOutcome.AMBIGUOUS]: 0,
    [DeliveryMatchOutcome.UNMATCHABLE]: 0,
    [DeliveryMatchOutcome.PENDING_REFERENCE]: 0,
  };
}

function addOutcomeCounts(
  totals: PenseroBackfillOutcomeCounts,
  report: DeliveryBackfillReport | null
): void {
  if (!report) {
    return;
  }
  for (const outcome of Object.values(DeliveryMatchOutcome)) {
    totals[outcome] += report.outcomeCounts[outcome];
  }
}

type OrganizationDayTallies = {
  organizationId: string;
  outcomeCounts: PenseroBackfillOutcomeCounts;
  backwardAttempts: BackwardDayAttempt[];
  recheckedDays: string[];
  dayFailures: FailedUnit[];
  daysAttempted: number;
  daysSucceeded: number;
  daysFailed: number;
  rowsWritten: number;
  artifactAssociationsWritten: number;
  peopleUnbridged: number;
  degraded: boolean;
};

function emptyDayTallies(organizationId: string): OrganizationDayTallies {
  return {
    organizationId,
    outcomeCounts: emptyOutcomeCounts(),
    backwardAttempts: [],
    recheckedDays: [],
    dayFailures: [],
    daysAttempted: 0,
    daysSucceeded: 0,
    daysFailed: 0,
    rowsWritten: 0,
    artifactAssociationsWritten: 0,
    peopleUnbridged: 0,
    degraded: false,
  };
}

function foldDayResult(
  tallies: OrganizationDayTallies,
  planned: PlannedBackfillDay,
  dayResult: DayAttemptResult
): void {
  tallies.daysAttempted += 1;
  if (planned.reason === BackfillDayReason.Recheck) {
    tallies.recheckedDays.push(planned.day);
  }
  if (planned.reason === BackfillDayReason.Backward) {
    tallies.backwardAttempts.push({
      day: planned.day,
      succeeded: dayResult.succeeded,
    });
  }
  if (dayResult.succeeded) {
    tallies.daysSucceeded += 1;
    tallies.rowsWritten += dayResult.report?.rowsWritten ?? 0;
    tallies.artifactAssociationsWritten +=
      dayResult.report?.artifactAssociationsWritten ?? 0;
    tallies.peopleUnbridged += dayResult.report?.peopleUnbridged ?? 0;
    addOutcomeCounts(tallies.outcomeCounts, dayResult.report);
  } else {
    tallies.daysFailed += 1;
    if (dayResult.failureReason !== null) {
      tallies.dayFailures.push({
        organizationId: tallies.organizationId,
        reason: dayResult.failureReason,
      });
    }
  }
  tallies.degraded = tallies.degraded || dayResult.degraded;
}

export function formatValidationSummary(
  summary: PenseroDeliveryValidationSummary
): string {
  const formatted = [
    "validation=true",
    `orgs=${summary.organizationsConsidered}`,
    `validated=${summary.organizationsValidated}`,
    `orgsSkipped=${summary.organizationsSkipped}`,
    `orgsFailed=${summary.organizationsFailed}`,
    `orgsDeferred=${summary.organizationsDeferred}`,
    `rowsSeen=${summary.rowsSeen}`,
    `continuationPending=${summary.continuationPending}`,
  ].join(" ");
  return summary.organizationFailureSummary
    ? `${formatted} ${formatFailureSummary(
        summary.organizationFailureSummary,
        FailureSummaryScope.Organization
      )}`
    : formatted;
}

export function formatSweepSummary(
  summary: PenseroBackfillSweepSummary
): string {
  return [
    `orgs=${summary.organizationsConsidered}`,
    `swept=${summary.organizationsSwept}`,
    `orgsFailed=${summary.organizationsFailed}`,
    `orgsDeferred=${summary.organizationsDeferred}`,
    `days=${summary.daysAttempted}`,
    `daysOk=${summary.daysSucceeded}`,
    `daysFailed=${summary.daysFailed}`,
    `rows=${summary.rowsWritten}`,
    `continuationPending=${summary.continuationPending}`,
  ].join(" ");
}
