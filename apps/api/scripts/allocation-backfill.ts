/**
 * ISS-13132: fills the allocation queue for the named organizations, from the
 * same staleness predicate `/cron/refresh-stale-allocations` walks.
 *
 * Usage, from `apps/api`:
 *   pnpm allocation:backfill --org <organization id> \
 *     [--org <organization id>]... [--max-sessions <n>]
 *
 * The package script runs under the `react-server` condition: the backfill
 * reaches the attribution archive replay, which reads transcripts through
 * `@repo/aws`, which imports `server-only`.
 *
 * ISS-14326 AC-6 made the walk a PRODUCER: it enqueues, and the drain stores.
 * This command runs both, calling the drain once per organization with no
 * wall-clock deadline, so it materializes what it enqueued before it exits
 * instead of leaving it to a later refresh run
 * (docs/runbooks/attribution-org-rollout.md).
 *
 * `--max-sessions` bounds sessions ENQUEUED, and the selection reads one row
 * more than that so the run can tell whether it left work behind. It defaults to
 * the cron's own budget rather than to no bound: omitting it used to reach the
 * runner with `Infinity`, which read the whole stale population in one
 * statement.
 *
 * Refuses to run unless `attribution-evidence-policy` is on for every named
 * organization (PRD-800 "Rollout"), and runs after that organization's
 * evidence backfill.
 */
import { fileURLToPath } from "node:url";
import { runAllocationBackfill } from "../app/agent-sessions/service/attribution/allocation-backfill";
import {
  AllocationRunSource,
  drainDueSessionAllocationRecomputes,
  emitAllocationProjectionMetrics,
} from "../app/agent-sessions/service/attribution/session-allocation-recompute-drain";
import { REFRESH_STALE_ALLOCATIONS_MAX_SESSIONS } from "../app/cron/refresh-stale-allocations/handler";
import { REFRESH_STALE_ALLOCATIONS_PER_SESSION_BUDGET_MS } from "../app/cron/refresh-stale-allocations/service";
import { assertAttributionEvidenceOnForOrganizations } from "./attribution-script-gate";

function values(name: string): string[] {
  return process.argv.flatMap((arg, index) =>
    arg === name && process.argv[index + 1]
      ? [process.argv[index + 1] ?? ""]
      : []
  );
}

function positiveInteger(name: string): number | undefined {
  const [raw] = values(name);
  if (raw === undefined) {
    return undefined;
  }
  const value = Number(raw);
  if (!(Number.isSafeInteger(value) && value > 0)) {
    throw new Error(`${name} requires a positive integer`);
  }
  return value;
}

export async function main(): Promise<void> {
  const organizationIds = values("--org");
  await assertAttributionEvidenceOnForOrganizations(organizationIds);
  // Annotated, not inferred: a conditional spread into this call is not
  // excess-property checked, which is how `--page-size` went on being parsed
  // and forwarded for a release after the option was deleted.
  const options: Parameters<typeof runAllocationBackfill>[0] = {
    maxSessions:
      positiveInteger("--max-sessions") ??
      REFRESH_STALE_ALLOCATIONS_MAX_SESSIONS,
    onProgress: (progress) => {
      process.stdout.write(`${JSON.stringify(progress)}\n`);
    },
    organizationIds,
  };
  const outcome = await runAllocationBackfill(options);
  process.stdout.write(`${JSON.stringify(outcome)}\n`);

  for (const organizationId of organizationIds) {
    const drained = await drainDueSessionAllocationRecomputes({
      deadline: Number.POSITIVE_INFINITY,
      organizationId,
      perSessionBudgetMs: REFRESH_STALE_ALLOCATIONS_PER_SESSION_BUDGET_MS,
    });

    emitAllocationProjectionMetrics(
      drained.projected,
      AllocationRunSource.BackfillScript,
      organizationId
    );
    process.stdout.write(`${JSON.stringify({ drained, organizationId })}\n`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.stack : String(error)}\n`
    );
    process.exitCode = 1;
  });
}
