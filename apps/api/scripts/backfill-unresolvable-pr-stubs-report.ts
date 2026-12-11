import {
  RECONCILE_SESSION_LINKED_TARGET_BATCH,
  RECONCILE_VERIFIED_TAIL_BATCH_RESERVE,
} from "@/app/cron/reconcile-pull-requests/session-linked-targets";
import type {
  ClearedStubRow,
  RevertResult,
  UnresolvableStubGroup,
  UnresolvableStubPopulation,
} from "./backfill-unresolvable-pr-stubs-queries";
import { type ScriptOutput, scriptOutput } from "./script-progress-output";

const RECONCILE_TICKS_PER_HOUR = 4;

export const RECONCILER_STUB_QUEUEING_CLIFF =
  (RECONCILE_SESSION_LINKED_TARGET_BATCH -
    RECONCILE_VERIFIED_TAIL_BATCH_RESERVE) *
  RECONCILE_TICKS_PER_HOUR;

export async function reportPopulation(
  population: UnresolvableStubPopulation,
  limit: number | null,
  output: ScriptOutput = scriptOutput
): Promise<void> {
  await output.log(
    `Eligible unresolvable factless desktop PR stubs: ${population.eligibleTotal}`
  );
  await output.log(
    `Cleared by this run: ${population.selectedTotal} of ${population.eligibleTotal} eligible (LIMIT ${limit ?? "none"})`
  );
  if (population.truncated) {
    await output.log(
      `TRUNCATED: ${population.eligibleTotal - population.selectedTotal} eligible row(s) are NOT cleared by this run. ` +
        "The per-group step below is THIS RUN's selection, not the eligible population — " +
        "announce it as a partial step and re-run to clear the remainder."
    );
  }
  await output.log(
    "Delivery-coverage numerator (trustedVerifiedPrCount) step for THIS RUN, per (org, repo):"
  );
  for (const group of population.groups) {
    await output.log(
      `  ${groupLabel(group)} -${group.selectedCount} of ${group.eligibleCount} eligible (desktop stub backlog ${group.desktopStubBacklog})`
    );
  }
  await reportQueueingCliff(population.groups, output);
}

export async function reportRealizedStep(
  cleared: ClearedStubRow[],
  projectedTotal: number,
  output: ScriptOutput = scriptOutput
): Promise<void> {
  await output.log(
    "\nRealized delivery-coverage numerator step (rows actually cleared), per (org, repo):"
  );
  if (cleared.length === 0) {
    await output.log("  (none — no row was cleared by this run)");
  }
  for (const [label, count] of groupClearedRows(cleared)) {
    await output.log(`  ${label} -${count}`);
  }
  if (cleared.length !== projectedTotal) {
    await output.log(
      `  NOTE: this run projected ${projectedTotal} row(s) and cleared ${cleared.length}. ` +
        "The difference left the population between the summary and the apply — " +
        "the realized grouping above is the authoritative step, not the projection."
    );
  }
}

export async function reportRevert(
  runId: string,
  result: RevertResult,
  output: ScriptOutput = scriptOutput
): Promise<void> {
  if (result.closedCount === 0) {
    await output.log(
      `Run ${runId}: nothing to revert — every capture was already reverted, or no capture carries this run id.`
    );
    return;
  }
  await output.log(
    `Reverted run ${runId}: ${result.restoredCount} row(s) restored, ${result.closedCount} capture(s) closed.`
  );
  if (result.closedCount !== result.restoredCount) {
    await output.log(
      `  ${result.closedCount - result.restoredCount} capture(s) were re-verified by the reconciler ` +
        "after clearing; their live measurement was left in place."
    );
  }
}

function groupClearedRows(cleared: ClearedStubRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of cleared) {
    const label = groupLabel(row);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return counts;
}

function groupLabel(group: {
  organizationId: string;
  repositoryFullName: string | null;
}): string {
  return `org=${group.organizationId} repo=${group.repositoryFullName ?? "(none)"}`;
}

async function reportQueueingCliff(
  groups: UnresolvableStubGroup[],
  output: ScriptOutput
): Promise<void> {
  const contended = groups.filter(
    (group) => Number(group.desktopStubBacklog) > RECONCILER_STUB_QUEUEING_CLIFF
  );
  for (const group of contended) {
    await output.log(
      `  WARNING ${groupLabel(group)}: backlog ${group.desktopStubBacklog} is past the reconciler's S=${RECONCILER_STUB_QUEUEING_CLIFF} queueing cliff, so these rows got FEWER retries than the cutoff assumes. Raise MIN_ATTEMPT_AGE_HOURS.`
    );
  }
}
